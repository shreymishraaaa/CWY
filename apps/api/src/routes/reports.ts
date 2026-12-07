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

export const reportsRouter: Router = Router();
reportsRouter.use(requireAuth, requireTenantContext);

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

reportsRouter.get(
  '/:spId/topic-wise',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    if (!(await canAccessPaper(req, spId))) return fail(res, 403, 'Forbidden.');
    ok(res, await getOrSetReport(spId, 'topic-wise', () => reportService.generateTopicWise(spId)));
  }),
);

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

const SCAN_LINK_SECONDS = 900;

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

export const studentReportsRouter: Router = Router();
studentReportsRouter.use(requireAuth, requireTenantContext);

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
      await getOrSetReport(
        `${tenantId}:${studentId}:${scope.board}:${scope.grade}`,
        'progress-dashboard',
        () =>
          reportService.generateProgressDashboard(tenantId, studentId, scope.board, scope.grade),
      ),
    );
  }),
);

studentReportsRouter.get(
  '/:studentId/mastery-sheets',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');
    const subjects = await subjectsReadableForStudent(req, studentId);
    const inputs = await loadStudentSheetInputs(req.tenant!.id, studentId, subjects);
    const removed =
      req.user!.id === studentId
        ? await papersRemovedByTeacher(inputs.map((input) => input.paperId))
        : new Set<string>();
    ok(res, inputs.filter((input) => !removed.has(input.paperId)).map(sheetOption));
  }),
);

studentReportsRouter.get(
  '/:studentId/effort',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');
    const tenantId = req.tenant!.id;
    const scope = await scopeOfStudent(tenantId, studentId);
    if (!scope) return fail(res, 400, 'This student has not finished setting up their profile.');

    ok(res, await computeEffort(tenantId, studentId, scope.board, scope.grade));
  }),
);
