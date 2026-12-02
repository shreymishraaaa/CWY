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

/**
 * The student dashboard: task cards (the spaced-repetition queue), confidence
 * bands, progress timeline, effort, analytics, study plan and weekly sheet.
 *
 * Substantially thinner than its predecessor. The analytics aggregation, the
 * timeline reduction, the effort maths and the study-plan generator all live in
 * `@cwy/core` now, where they are reusable by the worker and testable without an
 * HTTP request. What remains here is authorization, validation and shaping.
 *
 * Every endpoint is guarded by `canAccessStudent`: the student themselves, an
 * ADMIN, or a teacher who actually teaches them.
 */
export const dashboardRouter: Router = Router();
dashboardRouter.use(requireAuth, requireTenantContext);

const DAY_MS = 24 * 60 * 60 * 1000;

const taskCardQuery = z.object({
  subject: z.string().optional(),
  bin: z.enum(['GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK']).optional(),
  due: z.union([z.literal('true'), z.literal('1'), z.literal('false'), z.literal('0')]).optional(),
});

/** GET /api/v1/dashboard/:studentId/task-cards?subject=&bin=&due= */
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
    // A subject id names one year's row, a card's question another year's: the
    // filter is the subject's concept.
    const subjectConcept = subject
      ? ((await prisma.subject.findUnique({ where: { id: subject }, select: { conceptKey: true } }))
          ?.conceptKey ?? null)
      : null;

    // TEMPORARY — the cards of a paper its teacher removed leave its student's
    // board; a teacher reading the same board still sees them.
    const removedQuestions =
      req.user!.id === studentId ? await questionsOfRemovedPapers(req.tenant!.id) : [];

    const cards = await prisma.taskCard.findMany({
      where: {
        // This workspace's cards only: the same person keeps a separate board
        // in each workspace, and a teacher here is not entitled to the others.
        tenantId: req.tenant!.id,
        studentId,
        ...(removedQuestions.length ? { questionId: { notIn: removedQuestions } } : {}),
        // Scoped strictly to one board+grade — combinations are never mixed.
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
            // Stored keys, signed below (`withPictures`): a figure is part of
            // the question, so a card about one shows it.
            images: true,
            // Display text only. The answer key (`correctOptionIdx`) is NOT
            // selected here; the one-click reattempt route loads it separately,
            // server-side.
            options: true,
            // DELIBERATE: task cards are post-exam review material, so the model
            // answer IS exposed. The student has already attempted the question,
            // and access is restricted to them, an ADMIN, or their teacher. This
            // is never a pre-submission surface — those use stripQuestionForExam.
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

    // Batch-fetch the latest answer and marks per question. Two queries for the
    // whole page rather than two per card.
    const questionIds = cards.map((card) => card.questionId);
    const [attempts, results, withheld] = await Promise.all([
      // The answers given TO the card's question. A later try of the same
      // paper question may have shown a similar one, whose option index would
      // name a different choice here.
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
      // A card is post-exam review, but its question can also be on a paper the
      // student has open, or one their teacher set that they have not sat —
      // close it in a practice sitting and the model answer would be here.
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

    // Each card's question pictures signed, as every route that shows a student
    // a question signs them — a stored key shows nothing.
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

/**
 * Re-test scheduling for a MANUAL (drag or self-report) move.
 *
 * GREEN keeps the 14-day confirm-retest; the rest requeue sooner, in proportion
 * to how far the student is self-reporting they have slipped. Distinct from
 * `DUE_OFFSET_MS` in `@cwy/core`, which applies to a graded exam finalization —
 * a self-report is a hint, not evidence.
 */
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
      // `movedToGreenByStudent` predates the generalized move and stays
      // Green-specific by name; other bins have no equivalent flag.
      movedToGreenByStudent: targetBin === 'GREEN' ? true : undefined,
      dueDate: new Date(Date.now() + MANUAL_MOVE_DUE_OFFSET_MS[targetBin]),
    },
  });
}

const moveBody = z.object({
  targetBin: z.enum(['GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK']),
});

/**
 * PATCH /api/v1/dashboard/task-cards/:cardId/move
 *
 * A student self-reporting that a card belongs in a different bin. A strong hint,
 * not a graded attempt: the next real review or reattempt still runs SM-2 on top.
 */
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

/** PATCH /api/v1/dashboard/task-cards/:cardId/move-to-green — alias of the above. */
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

/** POST /api/v1/dashboard/task-cards/:cardId/review — a recall self-report. */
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

    // A successful recall keeps the current bin's quality; a forget is scored as
    // PINK (q=0).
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

/**
 * POST /api/v1/dashboard/task-cards/:cardId/reattempt
 *
 * A one-click MCQ reattempt from the card. Unlike `/review`, which self-reports
 * recall against existing evidence, this is a genuine new attempt: it grades
 * immediately and RECLASSIFIES the bin.
 *
 * Descriptive questions are not supported here — a polling AI-grade UI inside a
 * small flipped card is not worth it; those link out to Practice Mode.
 */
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

    // Graded on the spot with unlimited retries, so the same guard as every
    // other such grader: not a question a paper is still asking.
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

    // Recorded as a PracticeResult so it feeds the analytics breakdown, upserted
    // on (sessionId, questionId) like every other writer so a double-click cannot
    // duplicate rows.
    // Tenant-prefixed for the same reason as the scaffold pseudo-session: this
    // is a synthetic sessionId, so unlike a real StudentPaper id it does not
    // carry its workspace implicitly, and PracticeResult is unique on
    // (sessionId, questionId).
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

    // Seeded with the bin the NEW attempt just earned, not the card's prior bin:
    // a reattempt is real evidence, so it reclassifies.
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

// ──────────────────────── Bands, timeline, effort ────────────────────────

/** GET /api/v1/dashboard/:studentId/confidence-bands */
dashboardRouter.get(
  '/:studentId/confidence-bands',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');
    const scope = scopeFor(req, req.query);
    if (!scope) return fail(res, 400, 'board and grade are required.');

    // Keyed by the reader's own year's topics; a band stored under last
    // year's copy of a chapter is this year's band for it (see
    // confidenceBandsFor).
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

/** GET /api/v1/dashboard/:studentId/progress-timeline */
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

/** GET /api/v1/dashboard/:studentId/effort */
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

/** GET /api/v1/dashboard/:studentId/analytics-summary */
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

/**
 * GET /api/v1/dashboard/:studentId/study-plan
 *
 * Today's plan. Generated nightly by the cron, but generated lazily here too when
 * the day's row does not exist yet — a brand-new student should not have to wait
 * for the next 03:00 run to see anything. `generateDailyStudyPlan` upserts on
 * (studentId, dayKey), so this can never race into a duplicate.
 */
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
    // The unique key is (tenantId, studentId, dayKey) — board and grade are
    // stored but not part of it. A student who changes scope mid-day therefore
    // still has the previous cohort's row sitting on today's key; serving it
    // would show them a plan built from a syllabus they have left. Discarding it
    // here lets the upsert below replace it.
    if (plan && (plan.board !== scope.board || plan.grade !== scope.grade)) plan = null;
    plan ??= await generateDailyStudyPlan(tenantId, studentId, scope.board, scope.grade);
    ok(res, plan);
  }),
);

/**
 * GET /api/v1/dashboard/:studentId/weekly-sheet?weekKey=
 *
 * Read-only, unlike the daily study plan. Its aggregation scans every student's
 * last seven days at once, and a single-student on-demand path would duplicate
 * that for little benefit — a brand-new week with no struggle data yet produces
 * an empty sheet regardless. Returns null when the cron has not produced one, and
 * the client shows an empty state.
 */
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

    // Same (studentId, weekKey) collision as the daily plan, but this route
    // cannot regenerate — the sheet is a cron aggregate. An out-of-scope sheet
    // reads as the empty state the client already handles, until the next run.
    const inScope = sheet && scope && sheet.board === scope.board && sheet.grade === scope.grade;
    ok(res, inScope ? sheet : null);
  }),
);
