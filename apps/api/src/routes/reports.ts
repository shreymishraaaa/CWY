import { Router } from 'express';
import { prisma } from '@cwy/db';
import { scanKeysOf, type WrittenAnswerDTO } from '@cwy/config/contracts';
import { getOrSetReport, isKeyOwnedBy, presignGet } from '@cwy/utilities';
import {
  buildMasterySheet,
  can,
  computeEffort,
  loadMasterySheetInput,
  loadStudentSheetInputs,
  reportService,
  sheetOption,
} from '@cwy/core';
import { capabilityContext, requireAuth, requireTenantContext } from '../middleware/tenant';
import { answerReviewScope } from '../lib/answerReviewScope';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import {
  canAccessPaper,
  canAccessStudent,
  papersRemovedByTeacher,
  scopeOfStudent,
} from '../lib/access';
import { subjectsReadableForStudent } from '../lib/teacherScope';
import { fail, ok } from '../lib/envelope';

/**
 * Post-exam reports.
 *
 * All four per-paper reports are Redis-cached for an hour. The report worker
 * warms them on submission; a later teacher decision invalidates them so a
 * student sees the updated marks on their next read.
 */
export const reportsRouter: Router = Router();
reportsRouter.use(requireAuth, requireTenantContext);

/** GET /api/v1/reports/:spId/marks-breakdown */
reportsRouter.get(
  '/:spId/marks-breakdown',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    if (!(await canAccessPaper(req, spId))) return fail(res, 403, 'Forbidden.');
    ok(
      res,
      await getOrSetReport(spId, 'marks-breakdown', () =>
        reportService.generateMarksBreakdown(spId),
      ),
    );
  }),
);

/** GET /api/v1/reports/:spId/question-wise */
reportsRouter.get(
  '/:spId/question-wise',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    if (!(await canAccessPaper(req, spId))) return fail(res, 403, 'Forbidden.');
    ok(
      res,
      await getOrSetReport(spId, 'question-wise', () => reportService.generateQuestionWise(spId)),
    );
  }),
);

/** GET /api/v1/reports/:spId/topic-wise */
reportsRouter.get(
  '/:spId/topic-wise',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    if (!(await canAccessPaper(req, spId))) return fail(res, 403, 'Forbidden.');
    ok(res, await getOrSetReport(spId, 'topic-wise', () => reportService.generateTopicWise(spId)));
  }),
);

/** GET /api/v1/reports/:spId/time-analysis */
reportsRouter.get(
  '/:spId/time-analysis',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    if (!(await canAccessPaper(req, spId))) return fail(res, 403, 'Forbidden.');
    ok(
      res,
      await getOrSetReport(spId, 'time-analysis', () => reportService.generateTimeAnalysis(spId)),
    );
  }),
);

/**
 * GET /api/v1/reports/:spId/mastery-sheet — the one report a paper lands on.
 *
 * Not cached like the four tab reports above: those are read once at
 * submission, while this one carries the live review-queue column, and a
 * cached copy would tell a student a card is still waiting after they cleared
 * it. A teacher reads it only for a subject they hold in the child's class.
 */
reportsRouter.get(
  '/:spId/mastery-sheet',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    if (!(await canAccessPaper(req, spId))) return fail(res, 404, 'Report not found.');
    const input = await loadMasterySheetInput(req.tenant!.id, spId);
    if (!input) return fail(res, 404, 'Report not found.');
    const subjects = await subjectsReadableForStudent(req, input.studentId);
    if (subjects && !subjects.has(input.subject)) return fail(res, 404, 'Report not found.');
    ok(res, buildMasterySheet(input));
  }),
);

/** How long a scan's link lasts: the drawer is read, not left open for hours. */
const SCAN_LINK_SECONDS = 900;

/**
 * GET /api/v1/reports/:spId/answers/:questionId — one question's tries as the
 * student wrote them: each typed reply or uploaded scan, what the scan model
 * read in it and how sure it was, the AI's marks and the verdict. The student
 * reads their own (in the exam, as each try is graded, and after); a teacher
 * reads it for a subject they hold in the child's class, as the mastery sheet
 * is read. `canMark` says whether this caller may give or change the marks.
 *
 * The student's work and what was made of it — never the answer key.
 */
reportsRouter.get(
  '/:spId/answers/:questionId',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    const questionId = param(req, 'questionId');
    if (!(await canAccessPaper(req, spId))) return fail(res, 404, 'Answer not found.');
    const tenantId = req.tenant!.id;
    const sitting = await prisma.studentPaper.findFirst({
      where: { id: spId, tenantId },
      select: {
        studentId: true,
        paper: {
          select: {
            questionIds: true,
            subject: { select: { name: true } },
            classroom: { select: { archivedAt: true } },
          },
        },
      },
    });
    if (!sitting || !sitting.paper.questionIds.includes(questionId))
      return fail(res, 404, 'Answer not found.');
    const subjects = await subjectsReadableForStudent(req, sitting.studentId);
    if (subjects && !subjects.has(sitting.paper.subject.name))
      return fail(res, 404, 'Answer not found.');

    const [question, attempts, result] = await Promise.all([
      prisma.question.findUnique({
        where: { id: questionId },
        select: { prompt: true, maxMarks: true },
      }),
      prisma.attempt.findMany({
        where: { studentPaperId: spId, questionId },
        orderBy: { attemptIndex: 'asc' },
      }),
      prisma.questionResult.findUnique({
        where: { studentPaperId_questionId: { studentPaperId: spId, questionId } },
        select: { finalBin: true, earnedMarks: true, markedAt: true },
      }),
    ]);
    if (!question) return fail(res, 404, 'Answer not found.');

    // A similar question shown at a later try: only tries that exist are
    // listed, so each was already on the student's screen.
    const servedIds = [
      ...new Set(attempts.map((a) => a.servedQuestionId).filter((id) => id && id !== questionId)),
    ] as string[];
    const served = servedIds.length
      ? await prisma.question.findMany({
          where: { id: { in: servedIds } },
          select: { id: true, prompt: true },
        })
      : [];
    const servedText = new Map(served.map((q) => [q.id, q.prompt]));

    const pending = attempts.find((a) => a.reviewReason && a.isCorrect === null);
    // Every page of a scan, signed. A key's prefix is the ownership check: the
    // sitting's student's own scan. `scanUrl` stays the first page, as it was.
    const scanLinks = async (attempt: { s3Key: string | null; scanKeys: string[] }) => {
      const pages = scanKeysOf(attempt).filter((key) =>
        isKeyOwnedBy(key, tenantId, sitting.studentId, 'scans'),
      );
      const scanUrls = await Promise.all(pages.map((key) => presignGet(key, SCAN_LINK_SECONDS)));
      return { scanUrl: scanUrls[0] ?? null, scanUrls };
    };
    const tries = await Promise.all(
      attempts.map(async (attempt) => ({
        attemptId: attempt.id,
        attemptIndex: attempt.attemptIndex,
        answerMethod: attempt.answerMethod,
        typedAnswer: attempt.answerMethod === 'TYPED' ? attempt.submittedAnswer : null,
        ...(await scanLinks(attempt)),
        transcript: attempt.scanTranscript,
        scanConfidence: attempt.scanConfidence,
        aiMarks:
          attempt.gradedBy === 'ai' && attempt.isCorrect !== null ? attempt.partialMarks : null,
        isCorrect: attempt.isCorrect,
        reviewReason: attempt.isCorrect === null ? attempt.reviewReason : null,
        teacherMarks: attempt.teacherMarks,
        servedQuestionText:
          attempt.servedQuestionId && attempt.servedQuestionId !== questionId
            ? (servedText.get(attempt.servedQuestionId) ?? null)
            : null,
      })),
    );

    // May this caller mark it? The review queue's own scope decides, so the
    // drawer never offers a box the routes would refuse.
    const canMark =
      can(capabilityContext(req), 'moderate:reports') &&
      !sitting.paper.classroom?.archivedAt &&
      Boolean(
        await prisma.studentPaper.findFirst({
          where: { AND: [{ id: spId, tenantId }, await answerReviewScope(req)] },
          select: { id: true },
        }),
      );

    const data: WrittenAnswerDTO = {
      questionId,
      questionNumber: sitting.paper.questionIds.indexOf(questionId) + 1,
      questionText: question.prompt ?? '',
      maxMarks: question.maxMarks,
      tries,
      result: result
        ? {
            finalBin: result.finalBin,
            earnedMarks: result.earnedMarks,
            markedByTeacher: Boolean(result.markedAt),
          }
        : null,
      canMark,
      pendingReviewId: pending?.id ?? null,
    };
    ok(res, data);
  }),
);

// ── Student-level reports, mounted at /api/v1/students ──

export const studentReportsRouter: Router = Router();
studentReportsRouter.use(requireAuth, requireTenantContext);

/** GET /api/v1/students/:studentId/progress-dashboard */
studentReportsRouter.get(
  '/:studentId/progress-dashboard',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');

    const tenantId = req.tenant!.id;
    const scope = await scopeOfStudent(tenantId, studentId);
    if (!scope) return fail(res, 400, 'This student has not finished setting up their profile.');

    ok(
      res,
      // Tenant AND scope are part of the cache key, not just the query. Keyed by
      // studentId alone, a scope change would serve the previous cohort's
      // dashboard for the rest of the hour-long TTL — and, now, one workspace's
      // dashboard would be served to the same student in another.
      await getOrSetReport(
        `${tenantId}:${studentId}:${scope.board}:${scope.grade}`,
        'progress-dashboard',
        () =>
          reportService.generateProgressDashboard(tenantId, studentId, scope.board, scope.grade),
      ),
    );
  }),
);

/**
 * GET /api/v1/students/:studentId/mastery-sheets — the Progress tab's picker.
 *
 * Every paper the child has started here, newest first, each card carrying the
 * figures of the sheet it opens. Narrowed on the server to the subjects the
 * caller may read — the teacher's console filtering it would only hide what
 * had already been sent.
 */
studentReportsRouter.get(
  '/:studentId/mastery-sheets',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');
    const subjects = await subjectsReadableForStudent(req, studentId);
    const inputs = await loadStudentSheetInputs(req.tenant!.id, studentId, subjects);
    // TEMPORARY — a paper its teacher removed leaves its student's results; the
    // teacher's view of the same student keeps it.
    const removed =
      req.user!.id === studentId
        ? await papersRemovedByTeacher(inputs.map((input) => input.paperId))
        : new Set<string>();
    ok(res, inputs.filter((input) => !removed.has(input.paperId)).map(sheetOption));
  }),
);

/** GET /api/v1/students/:studentId/effort */
studentReportsRouter.get(
  '/:studentId/effort',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');
    const tenantId = req.tenant!.id;
    const scope = await scopeOfStudent(tenantId, studentId);
    if (!scope) return fail(res, 400, 'This student has not finished setting up their profile.');

    // Computed directly rather than by generating the whole progress dashboard
    // and discarding the rest of it, which is what the old route did.
    ok(res, await computeEffort(tenantId, studentId, scope.board, scope.grade));
  }),
);
