import { Router, type Request } from 'express';
import { prisma, type Prisma } from '@cwy/db';
import type { AnswerReviewDTO } from '@cwy/config/contracts';
import { resolveStudentNames } from '@cwy/core';
import { isKeyOwnedBy, presignGet } from '@cwy/utilities';
import { requireCapability } from '../middleware/tenant';
import { heldClassrooms, readableTargets, readsWholeTenant } from '../lib/teacherScope';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';

/** Reuse the paper × classroom report scope, including each room's actual roster. */
async function answerReviewScope(req: Request): Promise<Prisma.StudentPaperWhereInput> {
  const tenantId = req.tenant!.id;
  if (readsWholeTenant(req)) return { tenantId };
  const [rooms, targets] = await Promise.all([heldClassrooms(req, {}), readableTargets(req, {})]);
  const students = new Map(rooms.map((room) => [room.id, room.studentIds]));
  return {
    tenantId,
    OR: targets.map((target) => ({
      paperId: target.paperId,
      studentId: { in: students.get(target.classroomId) ?? [] },
    })),
  };
}

export const answerReviewsRouter: Router = Router();

answerReviewsRouter.get(
  '/answer-reviews',
  requireCapability('moderate:reports'),
  asyncHandler(async (req, res) => {
    const reviews = await prisma.attempt.findMany({
      where: {
        reviewReason: { not: null },
        isCorrect: null,
        studentPaper: await answerReviewScope(req),
      },
      include: {
        studentPaper: {
          select: { studentId: true, paper: { select: { title: true, questionIds: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const [names, questions] = await Promise.all([
      resolveStudentNames(reviews.map((review) => review.studentPaper.studentId)),
      prisma.question.findMany({
        where: { id: { in: reviews.map((review) => review.questionId) } },
        select: { id: true, prompt: true },
      }),
    ]);
    const prompts = new Map(questions.map((question) => [question.id, question.prompt]));
    const data: AnswerReviewDTO[] = reviews.map((review) => ({
      id: review.id,
      studentPaperId: review.studentPaperId,
      questionId: review.questionId,
      studentName: names.get(review.studentPaper.studentId) ?? 'Student',
      paperTitle: review.studentPaper.paper.title,
      questionNumber: review.studentPaper.paper.questionIds.indexOf(review.questionId) + 1,
      questionText: prompts.get(review.questionId) ?? 'Question unavailable',
      submittedAnswer: review.submittedAnswer,
      hasScan: Boolean(review.s3Key),
      scanConfidence: review.scanConfidence,
      reviewReason: review.reviewReason!,
      attemptIndex: review.attemptIndex,
      createdAt: review.createdAt.toISOString(),
    }));
    return ok(res, data);
  }),
);

answerReviewsRouter.get(
  '/answer-reviews/:id/scan',
  requireCapability('moderate:reports'),
  asyncHandler(async (req, res) => {
    const review = await prisma.attempt.findFirst({
      where: {
        id: param(req, 'id'),
        reviewReason: { not: null },
        studentPaper: await answerReviewScope(req),
      },
      select: { s3Key: true, studentPaper: { select: { studentId: true } } },
    });
    if (
      !review?.s3Key ||
      !isKeyOwnedBy(review.s3Key, req.tenant!.id, review.studentPaper.studentId, 'scans')
    )
      return fail(res, 404, 'Scan not found.');
    return ok(res, { url: await presignGet(review.s3Key, 300) });
  }),
);
