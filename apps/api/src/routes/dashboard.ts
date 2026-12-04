import { Router } from 'express';
import { z } from 'zod';
import { answeredOneOf, prisma, subjectInYear } from '@cwy/db';
import { isoWeekKey, istDayKey, logger, type BinColor } from '@cwy/config';
import {
  computeAnalyticsSummary,
  computeEffort,
  computeProgressTimeline,
  confidenceBandsFor,
  generateDailyStudyPlan,
  scheduleCard,
} from '@cwy/core';
import { requireAuth, scopeFor, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import {
  canAccessStudent,
  questionInOpenSitting,
  questionsOfRemovedPapers,
  questionOnUnsatTeacherPaper,
  questionsWithAnswerWithheld,
  scopeOfStudent,
} from '../lib/access';
import { fail, ok } from '../lib/envelope';
import { withPictures } from '../lib/questionImages';

export const dashboardRouter: Router = Router();
dashboardRouter.use(requireAuth, requireTenantContext);

const DAY_MS = 24 * 60 * 60 * 1000;

const taskCardQuery = z.object({
  subject: z.string().optional(),
  bin: z.enum(['GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK']).optional(),
  due: z.union([z.literal('true'), z.literal('1'), z.literal('false'), z.literal('0')]).optional(),
});

dashboardRouter.get(
  '/:studentId/task-cards',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');

    const scope = scopeFor(req, req.query);
    if (!scope) return fail(res, 400, 'board and grade are required.');

    const parsed = taskCardQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid filters.');
    const { subject, bin, due } = parsed.data;
    const onlyDue = due === 'true' || due === '1';
    const subjectConcept = subject
      ? ((await prisma.subject.findUnique({ where: { id: subject }, select: { conceptKey: true } }))
          ?.conceptKey ?? null)
      : null;

    const removedQuestions =
      req.user!.id === studentId ? await questionsOfRemovedPapers(req.tenant!.id) : [];

    const cards = await prisma.taskCard.findMany({
      where: {
        tenantId: req.tenant!.id,
        studentId,
        ...(removedQuestions.length ? { questionId: { notIn: removedQuestions } } : {}),
        question: {
          board: scope.board,
          grade: scope.grade,
          ...(subject
            ? {
                subtopic: {
                  topic: subjectConcept
                    ? { subject: { conceptKey: subjectConcept } }
                    : { subjectId: subject },
                },
              }
            : {}),
        },
        ...(bin ? { currentBin: bin } : {}),
        ...(onlyDue ? { dueDate: { lte: new Date() } } : {}),
      },
      orderBy: { dueDate: 'asc' },
      include: {
        question: {
          select: {
            id: true,
            prompt: true,
            maxMarks: true,
            type: true,
            images: true,
            options: true,
            correctAnswer: true,
            tipsText: true,
            videoRef: true,
            theoryRef: true,
            scaffoldSetRef: true,
            subtopic: {
              select: {
                id: true,
                name: true,
                topic: { select: { id: true, name: true, subjectId: true } },
              },
            },
          },
        },
      },
    });

    const questionIds = cards.map((card) => card.questionId);
    const [attempts, results, withheld] = await Promise.all([
      prisma.attempt.findMany({
        where: {
          ...answeredOneOf(questionIds),
          studentPaper: { tenantId: req.tenant!.id, studentId },
        },
        orderBy: { createdAt: 'desc' },
        select: { questionId: true, servedQuestionId: true, submittedAnswer: true },
      }),
      prisma.questionResult.findMany({
        where: {
          questionId: { in: questionIds },
          studentPaper: { tenantId: req.tenant!.id, studentId },
        },
        orderBy: { createdAt: 'desc' },
        select: { questionId: true, earnedMarks: true },
      }),
      questionsWithAnswerWithheld(req.tenant!.id, studentId, questionIds),
    ]);

    const latestAnswer = new Map<string, string | null>();
    for (const attempt of attempts) {
      const answered = attempt.servedQuestionId ?? attempt.questionId;
      if (!latestAnswer.has(answered)) {
        latestAnswer.set(answered, attempt.submittedAnswer ?? null);
      }
    }
    const latestMarks = new Map<string, number>();
    for (const result of results) {
      if (!latestMarks.has(result.questionId)) {
        latestMarks.set(result.questionId, result.earnedMarks);
      }
    }

    const shown = await withPictures(
      cards.map((card) => ({
        id: card.id,
        questionId: card.questionId,
        currentBin: card.currentBin,
        dueDate: card.dueDate,
        lastReviewedAt: card.lastReviewedAt,
        easeFactor: card.easeFactor,
        reviewCount: card.reviewCount,
        movedToGreenByStudent: card.movedToGreenByStudent,
        confirmedGreen: card.confirmedGreen,
        subjectId: card.question.subtopic.topic.subjectId,
        topicId: card.question.subtopic.topic.id,
        topicName: card.question.subtopic.topic.name,
        subtopicId: card.question.subtopic.id,
        subtopicName: card.question.subtopic.name,
        questionText: card.question.prompt ?? '',
        images: card.question.images,
        questionType: card.question.type,
        options: (card.question.options as unknown as string[] | null) ?? null,
        correctAnswer: withheld.has(card.questionId) ? null : (card.question.correctAnswer ?? null),
        submittedAnswer: latestAnswer.get(card.questionId) ?? null,
        earnedMarks: latestMarks.get(card.questionId) ?? 0,
        maxMarks: card.question.maxMarks,
        tipsText: card.question.tipsText ?? null,
        videoRef: card.question.videoRef ?? null,
        theoryRef: card.question.theoryRef ?? null,
        scaffoldSetRef: card.question.scaffoldSetRef ?? null,
      })),
    );
    ok(res, shown);
  }),
);

const MANUAL_MOVE_DUE_OFFSET_MS: Record<BinColor, number> = {
  GREEN: 14 * DAY_MS,
  PURPLE: 7 * DAY_MS,
  BLUE: 3 * DAY_MS,
  ORANGE: 0,
  PINK: 0,
};

async function performManualMove(cardId: string, targetBin: BinColor) {
  return prisma.taskCard.update({
    where: { id: cardId },
    data: {
      currentBin: targetBin,
      movedToGreenByStudent: targetBin === 'GREEN' ? true : undefined,
      dueDate: new Date(Date.now() + MANUAL_MOVE_DUE_OFFSET_MS[targetBin]),
    },
  });
}

const moveBody = z.object({
  targetBin: z.enum(['GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK']),
});

dashboardRouter.patch(
  '/task-cards/:cardId/move',
  asyncHandler(async (req, res) => {
    const parsed = moveBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, 'Body { targetBin: GREEN|PURPLE|BLUE|ORANGE|PINK } is required.');
    }

    const card = await prisma.taskCard.findFirst({
      where: { id: param(req, 'cardId'), tenantId: req.tenant!.id },
    });
    if (!card) return fail(res, 404, 'Task card not found.');
    if (!(await canAccessStudent(req, card.studentId))) return fail(res, 403, 'Forbidden.');

    const updated = await performManualMove(card.id, parsed.data.targetBin);
    logger.info('Card bin moved (self-report)', {
      cardId: card.id,
      from: card.currentBin,
      to: parsed.data.targetBin,
    });
    ok(res, updated);
  }),
);

dashboardRouter.patch(
  '/task-cards/:cardId/move-to-green',
  asyncHandler(async (req, res) => {
    const card = await prisma.taskCard.findFirst({
      where: { id: param(req, 'cardId'), tenantId: req.tenant!.id },
    });
    if (!card) return fail(res, 404, 'Task card not found.');
    if (!(await canAccessStudent(req, card.studentId))) return fail(res, 403, 'Forbidden.');

    const updated = await performManualMove(card.id, 'GREEN');
    logger.info('Card moved to green (self-report)', { cardId: card.id });
    ok(res, updated);
  }),
);

const reviewBody = z.object({ recalled: z.boolean() });

dashboardRouter.post(
  '/task-cards/:cardId/review',
  asyncHandler(async (req, res) => {
    const parsed = reviewBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Body { recalled: boolean } is required.');

    const card = await prisma.taskCard.findFirst({
      where: { id: param(req, 'cardId'), tenantId: req.tenant!.id },
    });
    if (!card) return fail(res, 404, 'Task card not found.');
    if (!(await canAccessStudent(req, card.studentId))) return fail(res, 403, 'Forbidden.');

    const sm2 = scheduleCard({
      taskCardId: card.id,
      currentBin: parsed.data.recalled ? card.currentBin : 'PINK',
      easeFactor: card.easeFactor,
      reviewCount: card.reviewCount,
    });

    const confirmedGreen =
      parsed.data.recalled && sm2.newReviewCount >= 2 ? true : card.confirmedGreen;

    ok(
      res,
      await prisma.taskCard.update({
        where: { id: card.id },
        data: {
          easeFactor: sm2.newEaseFactor,
          reviewCount: sm2.newReviewCount,
          dueDate: sm2.newDueDate,
          lastReviewedAt: new Date(),
          confirmedGreen,
        },
      }),
    );
  }),
);

const reattemptBody = z.object({ selectedIdx: z.number().int().min(0) });

dashboardRouter.post(
  '/task-cards/:cardId/reattempt',
  asyncHandler(async (req, res) => {
    const parsed = reattemptBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Body { selectedIdx: number } is required.');

    const card = await prisma.taskCard.findFirst({
      where: { id: param(req, 'cardId'), tenantId: req.tenant!.id },
    });
    if (!card) return fail(res, 404, 'Task card not found.');
    if (!(await canAccessStudent(req, card.studentId))) return fail(res, 403, 'Forbidden.');

    if (await questionInOpenSitting(card.tenantId, card.studentId, card.questionId)) {
      return fail(res, 409, 'Finish the paper this question is in first.');
    }
    if (await questionOnUnsatTeacherPaper(card.tenantId, card.studentId, card.questionId)) {
      return fail(res, 409, 'This question is on a paper your teacher set. Answer it there first.');
    }

    const question = await prisma.question.findUnique({ where: { id: card.questionId } });
    if (!question) return fail(res, 404, 'Question not found.');
    if (question.type !== 'MCQ') {
      return fail(
        res,
        400,
        'Reattempt here supports MCQ only — try this subtopic in Practice Mode for descriptive questions.',
      );
    }

    const isCorrect = parsed.data.selectedIdx === question.correctOptionIdx;
    const newBin: BinColor = isCorrect ? 'GREEN' : 'PINK';

    const reattemptSessionId = `task-reattempt:${card.tenantId}:${card.studentId}:${card.questionId}`;
    await prisma.practiceResult.upsert({
      where: { sessionId_questionId: { sessionId: reattemptSessionId, questionId: question.id } },
      create: {
        tenantId: card.tenantId,
        studentId: card.studentId,
        questionId: question.id,
        sessionId: reattemptSessionId,
        board: question.board,
        grade: question.grade,
        bin: newBin,
        source: 'task_reattempt',
      },
      update: { bin: newBin },
    });

    const sm2 = scheduleCard({
      taskCardId: card.id,
      currentBin: newBin,
      easeFactor: card.easeFactor,
      reviewCount: card.reviewCount,
    });
    const confirmedGreen = isCorrect && sm2.newReviewCount >= 2 ? true : card.confirmedGreen;

    const updated = await prisma.taskCard.update({
      where: { id: card.id },
      data: {
        currentBin: newBin,
        easeFactor: sm2.newEaseFactor,
        reviewCount: sm2.newReviewCount,
        dueDate: sm2.newDueDate,
        lastReviewedAt: new Date(),
        confirmedGreen,
      },
    });

    logger.info('Task card reattempted', { cardId: card.id, isCorrect, newBin });
    ok(res, { isCorrect, card: updated });
  }),
);

dashboardRouter.get(
  '/:studentId/confidence-bands',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');
    const scope = scopeFor(req, req.query);
    if (!scope) return fail(res, 400, 'board and grade are required.');

    const topics = await prisma.topic.findMany({
      where: { subject: { board: scope.board, grade: scope.grade, ...subjectInYear(req.tenant!) } },
      select: { id: true, conceptKey: true },
    });
    const bands = await confidenceBandsFor(
      { tenantId: req.tenant!.id, studentId, board: scope.board, grade: scope.grade },
      topics,
    );
    ok(
      res,
      [...bands].map(([topicId, band]) => ({ topicId, ...band })),
    );
  }),
);

dashboardRouter.get(
  '/:studentId/progress-timeline',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');
    const scope = scopeFor(req, req.query);
    if (!scope) return fail(res, 400, 'board and grade are required.');

    ok(res, await computeProgressTimeline(req.tenant!.id, studentId, scope.board, scope.grade));
  }),
);

dashboardRouter.get(
  '/:studentId/effort',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');
    const scope = scopeFor(req, req.query);
    if (!scope) return fail(res, 400, 'board and grade are required.');

    ok(res, await computeEffort(req.tenant!.id, studentId, scope.board, scope.grade));
  }),
);

dashboardRouter.get(
  '/:studentId/analytics-summary',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');
    const scope = scopeFor(req, req.query);
    if (!scope) return fail(res, 400, 'board and grade are required.');

    ok(res, await computeAnalyticsSummary(req.tenant!.id, studentId, scope.board, scope.grade));
  }),
);

dashboardRouter.get(
  '/:studentId/study-plan',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');
    const scope = scopeFor(req, req.query);
    if (!scope) return fail(res, 400, 'board and grade are required.');

    const tenantId = req.tenant!.id;
    const dayKey = istDayKey();
    let plan = await prisma.dailyStudyPlan.findUnique({
      where: { tenantId_studentId_dayKey: { tenantId, studentId, dayKey } },
    });
    if (plan && (plan.board !== scope.board || plan.grade !== scope.grade)) plan = null;
    plan ??= await generateDailyStudyPlan(tenantId, studentId, scope.board, scope.grade);
    ok(res, plan);
  }),
);

dashboardRouter.get(
  '/:studentId/weekly-sheet',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');

    const parsed = z.object({ weekKey: z.string().min(1).optional() }).safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid weekKey.');
    const weekKey = parsed.data.weekKey ?? isoWeekKey();

    const tenantId = req.tenant!.id;
    const scope = await scopeOfStudent(tenantId, studentId);
    const sheet = await prisma.weeklySheet.findUnique({
      where: { tenantId_studentId_weekKey: { tenantId, studentId, weekKey } },
    });

    const inScope = sheet && scope && sheet.board === scope.board && sheet.grade === scope.grade;
    ok(res, inScope ? sheet : null);
  }),
);
