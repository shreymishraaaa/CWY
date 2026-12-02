/**
 * TEMPORARY — "Remove" on a row of the teacher's My papers, asked for while
 * papers are being tried out (December 2026), to be taken away later. It is
 * this file, `RemovePaperButton.tsx` in the web app, and one mount line in
 * `teacher.ts`: removing the feature is deleting the two files and that line.
 *
 * What "remove" does depends on whether students could ever have seen it:
 *
 *  - A paper never published (still being read, failed, or ready to publish)
 *    is deleted. A read still running finds nothing when it ends, and stops.
 *  - A published paper is WITHDRAWN, never deleted (`Paper.withdrawnAt`; its
 *    sittings forbid deleting it): it leaves the teacher's list, and its
 *    students' side entirely — Assigned, homework, their results and reports,
 *    reopening the exam, its review cards (`removedTeacherPaperWhere` in
 *    `lib/access.ts`, and its call sites, each marked TEMPORARY). The rows all
 *    stay, and the teacher's analytics keep the results.
 *
 * Only the teacher who set it, in this workspace, and never a paper of a
 * previous year's class, which is read-only.
 */
import { Router } from 'express';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import { ARCHIVED_CLASS } from '@cwy/core';
import { requireCapability, requireVerified } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';

export const teacherPaperRemovalRouter: Router = Router();

/** A class of a previous year: its papers are history, and nothing about them changes. */
async function classArchived(tenantId: string, classroomId: string | null): Promise<boolean> {
  if (!classroomId) return false;
  const room = await prisma.classroom.findFirst({
    where: { id: classroomId, tenantId },
    select: { archivedAt: true },
  });
  return Boolean(room?.archivedAt);
}

/**
 * DELETE /api/v1/teacher/papers/:id — `:id` is a My papers row's id: an
 * upload's (a CustomPaper), or a published paper's that has none.
 */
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

    // A published paper from before uploads were kept as rows: withdrawn alone.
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
