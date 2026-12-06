import { Router } from 'express';
import { z } from 'zod';
import {
  offeredSubTopicWhere,
  offeredTopicWhere,
  prisma,
  questionsUnderWhere,
  sameConceptWhere,
  scaffoldLevelsOf,
  subtopicConcepts,
  visibleTo,
} from '@cwy/db';
import type { ScaffoldTopic } from '@cwy/config/contracts';
import { confidenceBandsFor, stripQuestionForExam } from '@cwy/core';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { questionInOpenSitting, questionOnUnsatTeacherPaper, studentScope } from '../lib/access';
import { fail, ok } from '../lib/envelope';
import { withPictures } from '../lib/questionImages';

export const scaffoldRouter: Router = Router();
scaffoldRouter.use(requireAuth, requireTenantContext);

const MAX_LEVEL = 3;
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

    const subject = await prisma.subject.findFirst({
      where: { id: subjectId, board: s.board, grade: s.grade },
    });
    if (!subject) return fail(res, 404, 'Subject not found for your board/grade.');

    const from = fromTopicId
      ? await prisma.topic.findFirst({
          where: { id: fromTopicId, subjectId },
          select: { order: true, unit: { select: { id: true, order: true } } },
        })
      : null;

    const topics = await prisma.topic.findMany({
      where: { subjectId, ...offeredTopicWhere(req.tenant!) },
      orderBy: [{ unit: { order: 'asc' } }, { order: 'asc' }],
      select: {
        id: true,
        name: true,
        order: true,
        conceptKey: true,
        unit: { select: { id: true, name: true, order: true } },
        subtopics: {
          where: offeredSubTopicWhere(req.tenant!),
          select: { id: true, name: true, conceptKey: true },
        },
      },
    });

    const authored = await prisma.scaffoldLevel.findMany({
      where: {
        board: s.board,
        grade: s.grade,
        subtopic: sameConceptWhere(topics.flatMap((t) => t.subtopics)),
      },
      select: { subtopic: { select: { conceptKey: true } } },
      distinct: ['subtopicId'],
    });
    const hasContent = new Set(authored.map((row) => row.subtopic.conceptKey));

    const withContent = topics
      .map((t) => ({ ...t, subtopics: t.subtopics.filter((st) => hasContent.has(st.conceptKey)) }))
      .filter((t) => t.subtopics.length > 0);

    const bands = await confidenceBandsFor(
      { tenantId: req.tenant!.id, studentId: req.user!.id, board: s.board, grade: s.grade },
      withContent,
    );

    const result = withContent.map((t): ScaffoldTopic => ({
      topicId: t.id,
      name: t.name,
      order: t.order,
      unitId: t.unit.id,
      unitName: t.unit.name,
      unitOrder: t.unit.order,
      isPrerequisite: from
        ? t.unit.id === from.unit.id
          ? t.order < from.order
          : t.unit.order < from.unit.order
        : false,
      confidenceBand: bands.get(t.id)?.band ?? null,
      subtopics: t.subtopics.map((st) => ({ subtopicId: st.id, name: st.name })),
    }));
    return ok(res, result);
  }),
);

scaffoldRouter.get(
  '/:subtopicId/levels',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Student board/grade missing from token.');

    const levels = await scaffoldLevelsOf(prisma, param(req, 'subtopicId'), s);
    return ok(
      res,
      levels.map(({ id, level, theoryNote, board, grade }) => ({
        id,
        level,
        theoryNote,
        board,
        grade,
      })),
    );
  }),
);

scaffoldRouter.get(
  '/:subtopicId/levels/:level',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Student board/grade missing from token.');
    const levelNum = Number(param(req, 'level'));
    if (!Number.isInteger(levelNum) || levelNum < 0 || levelNum > MAX_LEVEL) {
      return fail(res, 400, 'level must be 0–3.');
    }

    const sl = (await scaffoldLevelsOf(prisma, param(req, 'subtopicId'), s)).find(
      (row) => row.level === levelNum,
    );
    if (!sl) return fail(res, 404, 'Scaffold level not found for your board/grade.');
    const subtopics = await subtopicConcepts(prisma, [param(req, 'subtopicId')]);

    const practiceQuestions = sl.practiceQIds.length
      ? await prisma.question.findMany({
          where: {
            id: { in: sl.practiceQIds },
            board: s.board,
            grade: s.grade,
            ...visibleTo(req.tenant!.id),
          },
        })
      : [];

    const sidebranch = await prisma.question.findMany({
      where: {
        ...questionsUnderWhere(subtopics),
        board: s.board,
        grade: s.grade,
        id: { notIn: sl.practiceQIds },
        ...visibleTo(req.tenant!.id),
        type: 'MCQ',
      },
      orderBy: { frequencyCount: 'desc' },
      take: 5,
    });

    return ok(res, {
      level: sl.level,
      theoryNote: sl.theoryNote,
      workedExamples: sl.workedExamples,
      practiceQuestions: await withPictures(practiceQuestions.map(stripQuestionForExam)),
      sidebranchQuestions: await withPictures(sidebranch.map(stripQuestionForExam)),
    });
  }),
);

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

    const subtopics = await subtopicConcepts(prisma, [param(req, 'subtopicId')]);
    const question = subtopics.length
      ? await prisma.question.findFirst({
          where: {
            id: parsed.data.questionId,
            ...visibleTo(req.tenant!.id),
            ...questionsUnderWhere(subtopics),
            board: s.board,
            grade: s.grade,
          },
        })
      : null;
    if (!question) return fail(res, 404, 'Question not found.');
    if (await questionInOpenSitting(req.tenant!.id, req.user!.id, question.id)) {
      return fail(res, 409, 'Finish the paper this question is in first.');
    }
    if (await questionOnUnsatTeacherPaper(req.tenant!.id, req.user!.id, question.id)) {
      return fail(res, 409, 'This question is on a paper your teacher set. Answer it there first.');
    }

    let isCorrect: boolean;
    if (parsed.data.answerMethod === 'OPTION' && question.type === 'MCQ') {
      isCorrect = Number(parsed.data.answer) === question.correctOptionIdx;
    } else {
      return fail(
        res,
        400,
        'Typed/scan scaffold grading routes via the AI service (not implemented here).',
      );
    }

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
