import { Router, type NextFunction, type Request, type Response } from 'express';
import { prisma } from '@cwy/db';
import {
  MAX_PDF_BYTES,
  MAX_QUESTION_IMAGE_BYTES,
  doubtPresignBody,
  paperPresignBody,
  questionImagePresignBody,
  questionImageUrlsBody,
  scanPresignBody,
} from '@cwy/config/contracts';
import { can } from '@cwy/core';
import { doubtKey, paperKey, presignPut, questionImageKey, scanKey } from '@cwy/utilities';
import {
  capabilityContext,
  requireAuth,
  requireTenantContext,
  requireCapability,
  requireVerified,
} from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { fail, ok } from '../lib/envelope';
import { pictureTenants, pictureUrls } from '../lib/questionImages';

export const uploadsRouter: Router = Router();
uploadsRouter.use(requireAuth, requireTenantContext);

uploadsRouter.post(
  '/presign',
  rateLimit({ windowMs: 60_000, max: 60, label: 'upload-presign', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = scanPresignBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(
        res,
        400,
        'studentPaperId, questionId and a supported contentType are required (JPEG, PNG, WEBP, HEIC).',
      );
    }
    const { studentPaperId, questionId, contentType, page } = parsed.data;

    const session = await prisma.studentPaper.findFirst({
      where: { id: studentPaperId, tenantId: req.tenant!.id },
      select: { studentId: true, status: true, paper: { select: { questionIds: true } } },
    });
    if (!session || session.studentId !== req.user!.id) {
      return fail(res, 404, 'Session not found.');
    }
    if (session.status !== 'in_progress') {
      return fail(res, 409, 'This paper has already been submitted.');
    }
    if (!session.paper.questionIds.includes(questionId)) {
      return fail(res, 404, 'Question not found in this paper.');
    }
    const review = await prisma.attempt.findFirst({
      where: { studentPaperId, questionId, reviewReason: { not: null } },
      select: { id: true },
    });
    if (review) return fail(res, 409, 'This answer is flagged for your teacher.');

    const s3Key = scanKey({
      tenantId: req.tenant!.id,
      userId: req.user!.id,
      studentPaperId,
      questionId,
      contentType,
      page,
    });
    const uploadUrl = await presignPut(s3Key, contentType);

    ok(res, { uploadUrl, s3Key });
  }),
);

uploadsRouter.post(
  '/doubt-presign',
  rateLimit({ windowMs: 60_000, max: 30, label: 'upload-doubt-presign', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = doubtPresignBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, 'A supported contentType is required (JPEG, PNG, WEBP, HEIC).');
    }

    const s3Key = doubtKey({
      tenantId: req.tenant!.id,
      userId: req.user!.id,
      contentType: parsed.data.contentType,
    });
    const uploadUrl = await presignPut(s3Key, parsed.data.contentType);

    ok(res, { uploadUrl, s3Key });
  }),
);

uploadsRouter.post(
  '/paper-presign',
  requireCapability('create:paper'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 5, label: 'upload-paper-presign', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = paperPresignBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(
        res,
        400,
        `A PDF filename and a size up to ${Math.floor(MAX_PDF_BYTES / 1024 / 1024)} MB are required.`,
      );
    }

    const s3Key = paperKey({ tenantId: req.tenant!.id, teacherId: req.user!.id });
    const uploadUrl = await presignPut(s3Key, parsed.data.contentType, {
      contentLength: parsed.data.sizeBytes,
    });

    ok(res, { uploadUrl, s3Key });
  }),
);

function requireQuestionWriter(req: Request, res: Response, next: NextFunction) {
  const ctx = capabilityContext(req);
  if (can(ctx, 'create:paper') || can(ctx, 'author:tenant-content') || can(ctx, 'author:content')) {
    return next();
  }
  return fail(res, 403, 'Forbidden');
}

uploadsRouter.post(
  '/question-image-presign',
  requireQuestionWriter,
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 60, label: 'question-image-presign', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = questionImagePresignBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(
        res,
        400,
        `A PNG, JPEG or WEBP picture up to ${Math.floor(MAX_QUESTION_IMAGE_BYTES / 1024 / 1024)} MB is required.`,
      );
    }
    const s3Key = questionImageKey({
      tenantId: req.tenant!.id,
      userId: req.user!.id,
      contentType: parsed.data.contentType,
    });
    const uploadUrl = await presignPut(s3Key, parsed.data.contentType, {
      contentLength: parsed.data.sizeBytes,
    });
    ok(res, { uploadUrl, s3Key });
  }),
);

uploadsRouter.post(
  '/question-image-urls',
  requireQuestionWriter,
  rateLimit({ windowMs: 60_000, max: 120, label: 'question-image-urls', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = questionImageUrlsBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Picture keys are required.');
    ok(res, { urls: await pictureUrls(parsed.data.keys, await pictureTenants(req.tenant!.id)) });
  }),
);
