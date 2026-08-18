import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@cwy/db';
import { stripQuestionForExam } from '@cwy/core';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { studentScope } from '../lib/access';
import { fail, ok } from '../lib/envelope';

/**
 * Scaffold Path engine. Content (ScaffoldLevel) is authored per board+grade and
 * only surfaces to the matching student. Attempts are practice-only — they write
 * PracticeResult and NEVER assign exam bins.
 */
export const scaffoldRouter: Router = Router();
scaffoldRouter.use(requireAuth, requireTenantContext);

const MAX_LEVEL = 3;
// GET /api/v1/scaffold/topics?subjectId=&fromTopicId=
//
// Proactive Scaffold Mode's topic/subtopic picker (as opposed to the reactive
// entry from a wrong attempt, which already knows its subtopicId). Only
// topics that actually have authored ScaffoldLevel content are returned —
// otherwise the picker would dead-end on a topic with nothing to show.
// When `fromTopicId` is given (deep-linked from Practice/Exam), topics with a
// lower Topic.order in the same subject are flagged `isPrerequisite`, so the
// picker can surface "strengthen the basics first" ahead of everything else.
const scaffoldTopicsQuery = z.object({
  subjectId: z.string().min(1),
  fromTopicId: z.string().min(1).optional(),
});
scaffoldRouter.get(
  '/topics',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Student board/grade missing from token.');
    const parsed = scaffoldTopicsQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'subjectId is required.');
    const { subjectId, fromTopicId } = parsed.data;

    const subject = await prisma.subject.findFirst({ where: { id: subjectId, board: s.board, grade: s.grade } });
    if (!subject) return fail(res, 404, 'Subject not found for your board/grade.');

    let fromOrder: number | null = null;
    if (fromTopicId) {
      const fromTopic = await prisma.topic.findFirst({ where: { id: fromTopicId, subjectId }, select: { order: true } });
      fromOrder = fromTopic?.order ?? null;
    }

    const topics = await prisma.topic.findMany({
      where: { subjectId },
      orderBy: { order: 'asc' },
      select: {
        id: true,
        name: true,
        order: true,
        subtopics: {
          select: { id: true, name: true, scaffoldLevels: { where: { board: s.board, grade: s.grade }, select: { id: true }, take: 1 } },
        },
      },
    });

    const withContent = topics
      .map((t) => ({ ...t, subtopics: t.subtopics.filter((st) => st.scaffoldLevels.length > 0) }))
      .filter((t) => t.subtopics.length > 0);

    const bands = await prisma.confidenceBand.findMany({
      where: { studentId: req.user!.id, board: s.board, grade: s.grade, topicId: { in: withContent.map((t) => t.id) } },
      select: { topicId: true, band: true },
    });
    const bandByTopic = new Map(bands.map((b) => [b.topicId, b.band]));

    const result = withContent.map((t) => ({
      topicId: t.id,
      name: t.name,
      order: t.order,
      isPrerequisite: fromOrder !== null ? t.order < fromOrder : false,
      confidenceBand: bandByTopic.get(t.id) ?? null,
      subtopics: t.subtopics.map((st) => ({ subtopicId: st.id, name: st.name })),
    }));
    return ok(res, result);
  }),
);

// GET /api/v1/scaffold/:subtopicId/levels  (no practiceQIds revealed)
scaffoldRouter.get(
  '/:subtopicId/levels',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Student board/grade missing from token.');

    const levels = await prisma.scaffoldLevel.findMany({
      where: { subtopicId: param(req, 'subtopicId'), board: s.board, grade: s.grade },
      orderBy: { level: 'asc' },
      select: { id: true, level: true, theoryNote: true, board: true, grade: true },
    });
    return ok(res, levels);
  }),
);

// GET /api/v1/scaffold/:subtopicId/levels/:level
scaffoldRouter.get(
  '/:subtopicId/levels/:level',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Student board/grade missing from token.');
    const levelNum = Number(param(req, 'level'));
    if (!Number.isInteger(levelNum) || levelNum < 0 || levelNum > MAX_LEVEL) {
      return fail(res, 400, 'level must be 0–3.');
    }

    const sl = await prisma.scaffoldLevel.findFirst({
      where: { subtopicId: param(req, 'subtopicId'), level: levelNum, board: s.board, grade: s.grade },
    });
    if (!sl) return fail(res, 404, 'Scaffold level not found for your board/grade.');

    // Practice questions for this level (answer keys stripped).
    const practiceQuestions = sl.practiceQIds.length
      ? await prisma.question.findMany({ where: { id: { in: sl.practiceQIds } } })
      : [];

    // Side-branch: extra same-subtopic practice ranked by frequency, excluding the level's set.
    const sidebranch = await prisma.question.findMany({
      where: { subtopicId: param(req, 'subtopicId'), board: s.board, grade: s.grade, id: { notIn: sl.practiceQIds } },
      orderBy: { frequencyCount: 'desc' },
      take: 5,
    });

    return ok(res, {
      level: sl.level,
      theoryNote: sl.theoryNote,
      workedExamples: sl.workedExamples,
      // The scaffold's own theoryNote/workedExamples above ARE the re-teach
      // content; the questions themselves still keep their hints gated.
      practiceQuestions: practiceQuestions.map(stripQuestionForExam),
      sidebranchQuestions: sidebranch.map(stripQuestionForExam),
    });
  }),
);

// POST /api/v1/scaffold/:subtopicId/attempt
const attemptBody = z.object({
  questionId: z.string().min(1),
  answer: z.string().nullable().optional(),
  answerMethod: z.enum(['OPTION', 'SCAN', 'TYPED', 'AUDIO']).default('OPTION'),
  level: z.number().int().min(0).max(MAX_LEVEL),
});
scaffoldRouter.post(
  '/:subtopicId/attempt',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Student board/grade missing from token.');
    const parsed = attemptBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid attempt payload.');

    const question = await prisma.question.findUnique({ where: { id: parsed.data.questionId } });
    if (!question) return fail(res, 404, 'Question not found.');

    // MCQ grades immediately; typed answers would route to the AI service.
    let isCorrect: boolean;
    if (parsed.data.answerMethod === 'OPTION' && question.type === 'MCQ') {
      isCorrect = Number(parsed.data.answer) === question.correctOptionIdx;
    } else {
      return fail(res, 400, 'Typed/scan scaffold grading routes via the AI service (not implemented here).');
    }

    // Practice-only tracking — no bin assignment on QuestionResult.
    // NOTE: scaffold rows are NOT backed by a StudentPaper. They are identified
    // by `source: 'scaffold'` and the `scaffold:` sessionId prefix (namespaced by
    // student); never join PracticeResult.sessionId → StudentPaper for these.
    // Upsert on (sessionId, questionId): the scaffold pseudo-session persists
    // across levels, so a re-attempt (or a double-submit) overwrites with the
    // newest bin/level instead of stacking duplicate rows.
    // The tenant leads the pseudo-session id. PracticeResult is unique on
    // (sessionId, questionId), and a real StudentPaper id is globally unique so
    // it carries its workspace implicitly — this synthetic id does not. Without
    // the tenant prefix, the same student practising the same subtopic in two
    // workspaces would collide, and the second write would silently overwrite
    // the first workspace's result.
    const scaffoldSessionId = `scaffold:${req.tenant!.id}:${req.user!.id}:${param(req, 'subtopicId')}`;
    await prisma.practiceResult.upsert({
      where: { sessionId_questionId: { sessionId: scaffoldSessionId, questionId: question.id } },
      create: {
        tenantId: req.tenant!.id,
        studentId: req.user!.id,
        questionId: question.id,
        sessionId: scaffoldSessionId,
        board: s.board,
        grade: s.grade,
        bin: isCorrect ? 'GREEN' : 'PINK',
        level: parsed.data.level,
        source: 'scaffold',
      },
      update: { bin: isCorrect ? 'GREEN' : 'PINK', level: parsed.data.level },
    });

    // Next action.
    let nextAction: 'advance' | 'sidebranch' | 'reattempt_original';
    if (parsed.data.level === MAX_LEVEL && isCorrect) {
      nextAction = 'reattempt_original';
    } else if (isCorrect) {
      nextAction = 'advance';
    } else {
      nextAction = 'sidebranch';
    }

    return ok(res, { isCorrect, nextAction });
  }),
);
