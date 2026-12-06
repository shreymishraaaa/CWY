import { Router } from 'express';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import { ARCHIVED_CLASS } from '@cwy/core';
import { requireCapability, requireVerified } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';

export const teacherPaperRemovalRouter: Router = Router();

async function classArchived(tenantId: string, classroomId: string | null): Promise<boolean> {
  if (!classroomId) return false;
  const room = await prisma.classroom.findFirst({
    where: { id: classroomId, tenantId },
    select: { archivedAt: true },
  });
  return Boolean(room?.archivedAt);
}

teacherPaperRemovalRouter.delete(
  '/papers/:id',
  requireCapability('create:paper'),
  requireVerified,
  asyncHandler(async (req, res) => {
    const tenantId = req.tenant!.id;
    const teacherId = req.user!.id;
    const id = param(req, 'id');

    const upload = await prisma.customPaper.findFirst({
      where: { id, tenantId, teacherId },
      select: { id: true, status: true, publishedPaperId: true, classroomId: true },
    });
    if (upload) {
      if (await classArchived(tenantId, upload.classroomId)) {
        return fail(res, 409, ARCHIVED_CLASS);
      }
      if (upload.status === 'publishing') {
        return fail(res, 409, 'This paper is being published. Try again in a moment.');
      }
      const withdrawn = await prisma.$transaction(async (tx) => {
        const paper = upload.publishedPaperId
          ? await tx.paper.updateMany({
              where: { id: upload.publishedPaperId, ownerTenantId: tenantId, withdrawnAt: null },
              data: { withdrawnAt: new Date() },
            })
          : null;
        await tx.customPaper.deleteMany({ where: { id: upload.id, tenantId, teacherId } });
        return Boolean(paper);
      });
      logger.info('Teacher removed a paper (temporary Remove)', {
        customPaperId: upload.id,
        status: upload.status,
        withdrewPaperId: withdrawn ? upload.publishedPaperId : null,
        by: teacherId,
      });
      return ok(res, { removed: true, withdrawn });
    }

    const paper = await prisma.paper.findFirst({
      where: { id, createdBy: teacherId, visibility: 'TENANT', ownerTenantId: tenantId },
      select: { id: true, classroomId: true, withdrawnAt: true },
    });
    if (!paper) return fail(res, 404, 'Paper not found.');
    if (await classArchived(tenantId, paper.classroomId)) return fail(res, 409, ARCHIVED_CLASS);
    if (!paper.withdrawnAt) {
      await prisma.paper.update({ where: { id: paper.id }, data: { withdrawnAt: new Date() } });
    }
    logger.info('Teacher removed a paper (temporary Remove)', {
      withdrewPaperId: paper.id,
      by: teacherId,
    });
    return ok(res, { removed: true, withdrawn: true });
  }),
);
