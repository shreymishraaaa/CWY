import { Router } from 'express';
import { prisma } from '@cwy/db';
import { scanKeysOf, teacherMarksBody, type AnswerReviewDTO } from '@cwy/config/contracts';
import { binForTeacherMarks, resolveStudentNames, setQuestionMarks } from '@cwy/core';
import {
  answerReviewJobId,
  enqueueAnswerReview,
  invalidateAssessmentReports,
  isKeyOwnedBy,
  presignGet,
  publishExamEvent,
} from '@cwy/utilities';
import { requireCapability, requireVerified } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { answerReviewScope } from '../lib/answerReviewScope';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';

const MARKS_TAKEN =
  'A teacher has already given this answer different marks. Refresh the review queue.';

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
        where: {
          id: { in: reviews.map((review) => review.servedQuestionId ?? review.questionId) },
        },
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
        submittedAnswer: review.answerMethod === 'SCAN' ? null : review.submittedAnswer,
        hasScan: scanKeysOf(review).length > 0,
        scanPages: scanKeysOf(review).length,
        scanConfidence: review.scanConfidence,
        transcript: review.scanTranscript,
        reviewReason: review.reviewReason!,
        attemptIndex: review.attemptIndex,
        maxMarks: question?.maxMarks ?? 0,
        teacherMarks: review.teacherMarks,
        teacherBin: review.teacherBin,
        resolutionState: state === 'completed' ? null : (state ?? null),
        createdAt: review.createdAt.toISOString(),
      };
    });
    return ok(res, data);
  }),
);

/**
 * POST /teacher/answer-reviews/:id/resolve — the teacher gives a flagged answer
 * its marks. They count exactly as given; the bucket follows from them
 * (`binForTeacherMarks`) and the worker applies both, with the card.
 */
answerReviewsRouter.post(
  '/answer-reviews/:id/resolve',
  requireCapability('moderate:reports'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 60, label: 'resolve-answer-review', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teacherMarksBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Give the marks in whole or half marks.');
    const { marks } = parsed.data;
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
    // A decision already saved stands: the same marks again is a retry.
    if (review.teacherBin && review.teacherMarks !== marks) return fail(res, 409, MARKS_TAKEN);
    const jobId = answerReviewJobId(id);
    if (review.reviewedAt) return ok(res, { jobId, resolved: true });
    if (!review.reviewReason || review.isCorrect !== null)
      return fail(res, 409, 'This answer is not awaiting teacher review.');

    // The PAPER's question: its maximum is what a report adds up, and its clock
    // separates Green from Purple.
    const question = await prisma.question.findUnique({
      where: { id: review.questionId },
      select: { maxMarks: true, allocatedSeconds: true },
    });
    if (!question) return fail(res, 404, 'Answer not found.');
    if (marks > question.maxMarks)
      return fail(res, 400, `This question is out of ${question.maxMarks} marks.`);
    const bin = binForTeacherMarks({
      marks,
      maxMarks: question.maxMarks,
      attemptIndex: review.attemptIndex,
      secondsTaken: review.secondsTaken,
      allocatedSeconds: question.allocatedSeconds,
    });

    // Persist the choice before enqueueing. A retry after a queue outage uses
    // the same choice; concurrent teachers cannot replace each other's decision.
    await prisma.attempt.updateMany({
      where: { id, studentPaper: scope, teacherBin: null, isCorrect: null },
      data: { teacherBin: bin, teacherMarks: marks, reviewedById: req.user!.id },
    });
    const saved = await prisma.attempt.findFirst({
      where: { id, studentPaper: scope },
      select: { teacherMarks: true },
    });
    if (saved?.teacherMarks !== marks) return fail(res, 409, MARKS_TAKEN);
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
      select: { s3Key: true, scanKeys: true, studentPaper: { select: { studentId: true } } },
    });
    // The key's prefix is the ownership check: the student's own scan, every page.
    const pages = review ? scanKeysOf(review) : [];
    if (
      !review ||
      pages.length === 0 ||
      pages.some(
        (key) => !isKeyOwnedBy(key, req.tenant!.id, review.studentPaper.studentId, 'scans'),
      )
    )
      return fail(res, 404, 'Scan not found.');
    const urls = await Promise.all(pages.map((key) => presignGet(key, 300)));
    return ok(res, { url: urls[0], urls });
  }),
);

/**
 * POST /teacher/student-papers/:spId/questions/:questionId/marks — a teacher's
 * marks in place of what a graded written question earned, when the AI (or an
 * earlier teacher) marked it wrongly. Only the marks change; the bucket and the
 * review card stand (`setQuestionMarks`). Same scope as the review queue.
 */
answerReviewsRouter.post(
  '/student-papers/:spId/questions/:questionId/marks',
  requireCapability('moderate:reports'),
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 60, label: 'set-question-marks', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = teacherMarksBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Give the marks in whole or half marks.');
    const { marks } = parsed.data;
    const tenantId = req.tenant!.id;
    const questionId = param(req, 'questionId');
    const sitting = await prisma.studentPaper.findFirst({
      where: { AND: [{ id: param(req, 'spId'), tenantId }, await answerReviewScope(req)] },
      select: {
        id: true,
        studentId: true,
        paperId: true,
        paper: {
          select: {
            board: true,
            grade: true,
            questionIds: true,
            classroom: { select: { archivedAt: true } },
          },
        },
      },
    });
    if (!sitting || !sitting.paper.questionIds.includes(questionId))
      return fail(res, 404, 'Answer not found.');
    if (sitting.paper.classroom?.archivedAt)
      return fail(res, 409, 'Archived classrooms are read-only.');

    const question = await prisma.question.findUnique({
      where: { id: questionId },
      select: { type: true, maxMarks: true },
    });
    if (!question) return fail(res, 404, 'Answer not found.');
    if (question.type === 'MCQ')
      return fail(res, 409, 'Multiple-choice answers are marked by their key, not by hand.');
    if (marks > question.maxMarks)
      return fail(res, 400, `This question is out of ${question.maxMarks} marks.`);

    const result = await setQuestionMarks({
      tenantId,
      studentPaperId: sitting.id,
      questionId,
      marks,
      teacherId: req.user!.id,
    });
    if (!result)
      return fail(
        res,
        409,
        'This answer has not been graded yet. An answer waiting for review is marked from the review queue.',
      );

    await invalidateAssessmentReports({
      tenantId,
      studentId: sitting.studentId,
      studentPaperId: sitting.id,
      paperId: sitting.paperId,
      board: sitting.paper.board,
      grade: sitting.paper.grade,
    });
    // A student still sitting the paper sees the new marks at once.
    await publishExamEvent({
      studentPaperId: sitting.id,
      event: 'question-graded',
      payload: result,
    });
    return ok(res, { earnedMarks: result.earnedMarks, markedByTeacher: true });
  }),
);
