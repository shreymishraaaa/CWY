import { Router } from 'express';
import { z } from 'zod';
import {
  frequencyByConcept,
  offeredSubTopicWhere,
  offeredTopicWhere,
  prisma,
  questionsUnderWhere,
  subtopicConcepts,
  visibleTo,
} from '@cwy/db';
import { logger, type BinColor } from '@cwy/config';
import {
  ENABLED_QUESTION_TYPES,
  topicCommonErrorsSchema,
  type PracticeTopic,
  type TopicCommonErrorsDTO,
} from '@cwy/config/contracts';
import {
  PRACTICE_TOPIC_PAPER_PREFIX,
  assignBin,
  confidenceBandsFor,
  revealSupportContent,
  stripQuestionForExam,
} from '@cwy/core';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { questionInOpenSitting, questionOnUnsatTeacherPaper, studentScope } from '../lib/access';
import { fail, ok } from '../lib/envelope';
import { withPictures } from '../lib/questionImages';
import { startPracticeSitting } from '../lib/practiceSitting';

export const practiceRouter: Router = Router();
practiceRouter.use(requireAuth, requireTenantContext);

const FAIL_BINS: BinColor[] = ['ORANGE', 'PINK'];
practiceRouter.get(
  '/topics',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Finish onboarding to set your board and grade first.');

    const topics = await prisma.topic.findMany({
      where: { subject: { board: s.board, grade: s.grade }, ...offeredTopicWhere(req.tenant!) },
      select: {
        id: true,
        name: true,
        subjectId: true,
        conceptKey: true,
        unit: { select: { id: true, name: true, order: true } },
        subtopics: { where: offeredSubTopicWhere(req.tenant!), select: { conceptKey: true } },
      },
      orderBy: [{ unit: { order: 'asc' } }, { order: 'asc' }],
    });

    const [frequency, bands] = await Promise.all([
      frequencyByConcept(
        prisma,
        topics.flatMap((t) => t.subtopics),
        { board: s.board, grade: s.grade },
      ),
      confidenceBandsFor(
        { tenantId: req.tenant!.id, studentId: req.user!.id, board: s.board, grade: s.grade },
        topics,
      ),
    ]);

    ok(
      res,
      topics.map((topic): PracticeTopic => ({
        topicId: topic.id,
        name: topic.name,
        subjectId: topic.subjectId,
        unitId: topic.unit.id,
        unitName: topic.unit.name,
        unitOrder: topic.unit.order,
        frequencyCount: topic.subtopics.reduce(
          (acc, st) => acc + (frequency.get(st.conceptKey) ?? 0),
          0,
        ),
        confidenceBand: bands.get(topic.id)?.band ?? null,
      })),
    );
  }),
);

const sessionBody = z.object({ topicId: z.string().min(1), subtopicId: z.string().optional() });

practiceRouter.post(
  '/sessions',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Finish onboarding to set your board and grade first.');

    const parsed = sessionBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'topicId is required.');

    const topic = await prisma.topic.findFirst({
      where: {
        id: parsed.data.topicId,
        subject: { board: s.board, grade: s.grade },
        ...offeredTopicWhere(req.tenant!),
      },
      select: { id: true, name: true, subjectId: true },
    });
    if (!topic) return fail(res, 404, 'Topic not found for your board/grade.');

    const subtopics = await prisma.subTopic.findMany({
      where: {
        topicId: topic.id,
        ...(parsed.data.subtopicId ? { id: parsed.data.subtopicId } : {}),
        ...offeredSubTopicWhere(req.tenant!),
      },
      select: { conceptKey: true },
    });
    const questions = subtopics.length
      ? await prisma.question.findMany({
          where: {
            board: s.board,
            grade: s.grade,
            ...visibleTo(req.tenant!.id),
            type: { in: [...ENABLED_QUESTION_TYPES] },
            ...questionsUnderWhere(subtopics),
          },
          orderBy: { frequencyCount: 'desc' },
        })
      : [];
    if (questions.length === 0) return fail(res, 400, 'No questions available for this topic.');

    const scope = parsed.data.subtopicId ? `${topic.id}_${parsed.data.subtopicId}` : topic.id;
    const practicePaperId = (
      req.tenant!.type === 'SCHOOL'
        ? `${PRACTICE_TOPIC_PAPER_PREFIX}${req.tenant!.id}_${s.board}_${s.grade}_${scope}`
        : `${PRACTICE_TOPIC_PAPER_PREFIX}${s.board}_${s.grade}_${scope}`
    ).toLowerCase();

    const { session } = await startPracticeSitting({
      tenantId: req.tenant!.id,
      studentId: req.user!.id,
      paperId: practicePaperId,
      title: `Practice · ${topic.name}`,
      subjectId: topic.subjectId,
      board: s.board,
      grade: s.grade,
      questions,
      ownedByTenant: req.tenant!.type === 'SCHOOL',
      createdBy: req.user!.id,
    });

    ok(
      res,
      {
        session,
        topic,
        questions: await withPictures(
          questions.map((q) => stripQuestionForExam(q as unknown as Record<string, unknown>)),
        ),
      },
      201,
    );
  }),
);

const practiceAttempt = z.object({
  questionId: z.string().min(1),
  answer: z.string().nullable().optional(),
  answerMethod: z.enum(['OPTION', 'SCAN', 'TYPED', 'AUDIO']),
  secondsTaken: z.number().int().nonnegative().default(0),
});

practiceRouter.post(
  '/sessions/:sessionId/attempts',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Finish onboarding to set your board and grade first.');

    const parsed = practiceAttempt.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid attempt payload.');

    const session = await prisma.studentPaper.findFirst({
      where: { id: param(req, 'sessionId'), tenantId: req.tenant!.id },
      include: { paper: { select: { questionIds: true } } },
    });
    if (!session || session.studentId !== req.user!.id) return fail(res, 404, 'Session not found.');
    if (!session.paper.questionIds.includes(parsed.data.questionId)) {
      return fail(res, 404, 'Question not found.');
    }

    const question = await prisma.question.findFirst({
      where: { id: parsed.data.questionId, ...visibleTo(req.tenant!.id) },
    });
    if (!question) return fail(res, 404, 'Question not found.');

    if (parsed.data.answerMethod !== 'OPTION' || question.type !== 'MCQ') {
      return fail(res, 400, 'Practice grading supports MCQ only.');
    }

    if (await questionInOpenSitting(req.tenant!.id, req.user!.id, question.id)) {
      return fail(res, 409, 'Finish the paper this question is in first.');
    }
    if (await questionOnUnsatTeacherPaper(req.tenant!.id, req.user!.id, question.id)) {
      return fail(res, 409, 'This question is on a paper your teacher set. Answer it there first.');
    }

    const isCorrect = Number(parsed.data.answer) === question.correctOptionIdx;
    const decision = assignBin(
      { attemptIndex: 1, isCorrect, secondsTaken: parsed.data.secondsTaken },
      { allocatedSeconds: question.allocatedSeconds, maxMarks: question.maxMarks },
    );
    const bin: BinColor = isCorrect ? (decision.bin ?? 'GREEN') : 'PINK';

    await prisma.practiceResult.upsert({
      where: { sessionId_questionId: { sessionId: session.id, questionId: question.id } },
      create: {
        tenantId: req.tenant!.id,
        studentId: req.user!.id,
        questionId: question.id,
        sessionId: session.id,
        board: s.board,
        grade: s.grade,
        bin,
        source: 'practice',
      },
      update: { bin },
    });

    const support = isCorrect
      ? null
      : revealSupportContent(question as unknown as Record<string, unknown>, [
          'tipsText',
          'theoryRef',
          'videoRef',
          'videos',
        ]);

    ok(res, { isCorrect, bin, support });
  }),
);

practiceRouter.get(
  '/formulas',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Finish onboarding to set your board and grade first.');

    const failures = await prisma.questionResult.findMany({
      where: {
        studentPaper: { studentId: req.user!.id },
        finalBin: { in: FAIL_BINS },
        question: { board: s.board, grade: s.grade },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        createdAt: true,
        question: { select: { theoryRef: true, subtopic: { select: { id: true, name: true } } } },
      },
    });

    const seen = new Map<
      string,
      { subtopicId: string; subtopicName: string; theoryRef: string | null; lastFailedAt: Date }
    >();
    for (const failure of failures) {
      const subtopic = failure.question.subtopic;
      if (!seen.has(subtopic.id)) {
        seen.set(subtopic.id, {
          subtopicId: subtopic.id,
          subtopicName: subtopic.name,
          theoryRef: failure.question.theoryRef ?? null,
          lastFailedAt: failure.createdAt,
        });
      }
    }
    ok(res, [...seen.values()]);
  }),
);

practiceRouter.get(
  '/topics/:topicId/common-errors',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Finish onboarding to set your board and grade first.');

    const topic = await prisma.topic.findFirst({
      where: {
        id: param(req, 'topicId'),
        subject: { board: s.board, grade: s.grade },
        ...offeredTopicWhere(req.tenant!),
      },
      select: { id: true, name: true, conceptKey: true },
    });
    if (!topic) return fail(res, 404, 'Topic not found for your board/grade.');

    const row = await prisma.topicCommonErrors.findUnique({
      where: { tenantId_conceptKey: { tenantId: req.tenant!.id, conceptKey: topic.conceptKey } },
      select: { errors: true, sampleSize: true, studentCount: true, refreshedAt: true },
    });

    const parsed = topicCommonErrorsSchema.safeParse(row?.errors ?? []);
    if (!parsed.success) {
      logger.warn('Unreadable common-errors row', {
        tenantId: req.tenant!.id,
        conceptKey: topic.conceptKey,
      });
    }
    const hasSummary = Boolean(row?.refreshedAt) && parsed.success && parsed.data.length > 0;

    const body: TopicCommonErrorsDTO = {
      topicId: topic.id,
      topicName: topic.name,
      errors: hasSummary && parsed.success ? parsed.data : [],
      sampleSize: hasSummary ? row!.sampleSize : 0,
      studentCount: hasSummary ? row!.studentCount : 0,
      refreshedAt: hasSummary ? row!.refreshedAt!.toISOString() : null,
    };
    ok(res, body);
  }),
);

practiceRouter.get(
  '/subtopics/:id/resources',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Finish onboarding to set your board and grade first.');

    const subtopics = await subtopicConcepts(prisma, [param(req, 'id')]);
    const questions = subtopics.length
      ? await prisma.question.findMany({
          where: {
            ...questionsUnderWhere(subtopics),
            board: s.board,
            grade: s.grade,
            ...visibleTo(req.tenant!.id),
          },
          select: { theoryRef: true, videoRef: true },
        })
      : [];

    ok(res, {
      theoryRefs: [
        ...new Set(questions.map((q) => q.theoryRef).filter((v): v is string => Boolean(v))),
      ],
      videoRefs: [
        ...new Set(questions.map((q) => q.videoRef).filter((v): v is string => Boolean(v))),
      ],
    });
  }),
);

practiceRouter.get(
  '/progress',
  asyncHandler(async (req, res) => {
    const results = await prisma.practiceResult.findMany({
      where: { tenantId: req.tenant!.id, studentId: req.user!.id },
      select: { bin: true, source: true },
    });
    const binCounts: Record<BinColor, number> = {
      GREEN: 0,
      PURPLE: 0,
      BLUE: 0,
      ORANGE: 0,
      PINK: 0,
    };
    for (const result of results) binCounts[result.bin] += 1;

    logger.info('Practice progress fetched', {
      studentId: req.user!.id,
      total: results.length,
    });
    ok(res, { total: results.length, binCounts });
  }),
);
