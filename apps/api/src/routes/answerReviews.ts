import { Router, type Request } from 'express';
import { prisma, type Prisma } from '@cwy/db';
import { resolveAnswerReviewBody, type AnswerReviewDTO } from '@cwy/config/contracts';
import { resolveStudentNames } from '@cwy/core';
import { answerReviewJobId, enqueueAnswerReview, isKeyOwnedBy, presignGet } from '@cwy/utilities';
import { requireCapability, requireVerified } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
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
    const [names, questions, jobs] = await Promise.all([
      resolveStudentNames(reviews.map((review) => review.studentPaper.studentId)),
      // The question the flagged answer ANSWERS — a similar one at a later try.
      prisma.question.findMany({
        where: { id: { in: reviews.map((review) => review.servedQuestionId ?? review.questionId) } },
        select: { id: true, prompt: true, maxMarks: true },
      }),
      prisma.job.findMany({
        where: {
          tenantId: req.tenant!.id,
          id: { in: reviews.map((r) => answerReviewJobId(r.id)) },
        },
        select: { id: true, state: true },
      }),
    ]);
    const questionsById = new Map(questions.map((question) => [question.id, question]));
    const states = new Map(jobs.map((job) => [job.id, job.state]));
    const data: AnswerReviewDTO[] = reviews.map((review) => {
      const question = questionsById.get(review.servedQuestionId ?? review.questionId);
      const state = states.get(answerReviewJobId(review.id));
      return {
        id: review.id,
        studentPaperId: review.studentPaperId,
        questionId: review.questionId,
        studentName: names.get(review.studentPaper.studentId) ?? 'Student',
        paperTitle: review.studentPaper.paper.title,
        questionNumber: review.studentPaper.paper.questionIds.indexOf(review.questionId) + 1,
        questionText: question?.prompt ?? 'Question unavailable',
        submittedAnswer: review.submittedAnswer,
        hasScan: Boolean(review.s3Key),
        scanConfidence: review.scanConfidence,
        reviewReason: review.reviewReason!,
        attemptIndex: review.attemptIndex,
        maxMarks: question?.maxMarks ?? 0,
        teacherBin: review.teacherBin,
        resolutionState: state === 'completed' ? null : (state ?? null),
        createdAt: review.createdAt.toISOString(),
      };
    });
    return ok(res, data);
  }),
);

answerReviewsRouter.post(
  '/answer-reviews/:id/resolve',
  requireCapability('moderate:reports'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 60, label: 'resolve-answer-review', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = resolveAnswerReviewBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Choose a valid mastery bucket.');
    const id = param(req, 'id');
    const scope = await answerReviewScope(req);
    const review = await prisma.attempt.findFirst({
      where: { id, studentPaper: scope },
      include: {
        studentPaper: {
          select: { paper: { select: { classroom: { select: { archivedAt: true } } } } },
        },
      },
    });
    if (!review) return fail(res, 404, 'Answer not found.');
    if (review.studentPaper.paper.classroom?.archivedAt)
      return fail(res, 409, 'Archived classrooms are read-only.');
    if (review.teacherBin && review.teacherBin !== parsed.data.bin)
      return fail(
        res,
        409,
        'A teacher has already assigned a different bucket. Refresh the review queue.',
      );
    const jobId = answerReviewJobId(id);
    if (review.reviewedAt) return ok(res, { jobId, resolved: true });
    if (!review.reviewReason || review.isCorrect !== null)
      return fail(res, 409, 'This answer is not awaiting teacher review.');

    // Persist the choice before enqueueing. A retry after a queue outage uses
    // the same choice; concurrent teachers cannot replace each other's decision.
    await prisma.attempt.updateMany({
      where: { id, studentPaper: scope, teacherBin: null, isCorrect: null },
      data: { teacherBin: parsed.data.bin, reviewedById: req.user!.id },
    });
    const saved = await prisma.attempt.findFirst({
      where: { id, studentPaper: scope },
      select: { teacherBin: true },
    });
    if (saved?.teacherBin !== parsed.data.bin)
      return fail(
        res,
        409,
        'A teacher has already assigned a different bucket. Refresh the review queue.',
      );
    await enqueueAnswerReview({ tenantId: req.tenant!.id, attemptId: id });
    return ok(res, { jobId, resolved: false }, 202);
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
