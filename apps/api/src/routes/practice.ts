import { Router } from 'express';
import { z } from 'zod';
import {
  frequencyByConcept,
  offeredSubTopicWhere,
  offeredTopicWhere,
  prisma,
  questionsUnderWhere,
  subtopicConcepts,
} from '@cwy/db';
import { logger, type BinColor } from '@cwy/config';
import {
  assignBin,
  confidenceBandsFor,
  revealSupportContent,
  stripQuestionForExam,
} from '@cwy/core';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { studentScope } from '../lib/access';
import { visibleTo } from '../lib/paperAuthoring';
import { fail, ok } from '../lib/envelope';

/**
 * Practice Mode.
 *
 * Results are tracked in `PracticeResult` and NEVER touch Exam Mode bins or
 * `QuestionResult`. That separation is the point of the mode: a student can drill
 * freely without it affecting the mastery record their reports are built from.
 *
 * Everything is scoped to the student's own board and grade.
 */
export const practiceRouter: Router = Router();
practiceRouter.use(requireAuth, requireTenantContext);

const FAIL_BINS: BinColor[] = ['ORANGE', 'PINK'];
/** GET /api/v1/practice/topics */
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
        subtopics: { where: offeredSubTopicWhere(req.tenant!), select: { conceptKey: true } },
      },
      orderBy: { order: 'asc' },
    });

    // By concept, not by row: the bank is filed under whichever year's
    // sub-topic it was written against, and a band under whichever year's
    // topic it was computed for (see @cwy/db content.ts).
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
      topics.map((topic) => ({
        topicId: topic.id,
        name: topic.name,
        subjectId: topic.subjectId,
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

/** POST /api/v1/practice/sessions */
practiceRouter.post(
  '/sessions',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Finish onboarding to set your board and grade first.');

    const parsed = sessionBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'topicId is required.');

    // A topic the school does not run is not found, the same as one from
    // another board — the picker never offered it.
    const topic = await prisma.topic.findFirst({
      where: {
        id: parsed.data.topicId,
        subject: { board: s.board, grade: s.grade },
        ...offeredTopicWhere(req.tenant!),
      },
      select: { id: true, name: true, subjectId: true },
    });
    if (!topic) return fail(res, 404, 'Topic not found for your board/grade.');

    // The topic's offered sub-topics in the reader's year; the questions are
    // whatever any year filed under the same concepts.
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
            // CWY's shared bank or this school's own — never another school's.
            ...visibleTo(req.tenant!.id),
            ...questionsUnderWhere(subtopics),
          },
          orderBy: { frequencyCount: 'desc' },
        })
      : [];
    if (questions.length === 0) return fail(res, 400, 'No questions available for this topic.');

    // A practice session is a REUSABLE Paper (deterministic id, upserted) plus a
    // fresh StudentPaper. Reusing the paper avoids unbounded Paper growth on every
    // practice start; session history still lives in the StudentPaper rows.
    const practicePaperId = `practice_${s.board}_${s.grade}_${topic.id}`.toLowerCase();
    const questionIds = questions.map((q) => q.id);
    const totalMarks = questions.reduce((a, q) => a + q.maxMarks, 0);
    const totalSeconds = questions.reduce((a, q) => a + q.allocatedSeconds, 0);
    const title = `Practice · ${topic.name}`;

    const paper = await prisma.paper.upsert({
      where: { id: practicePaperId },
      update: { questionIds, totalMarks, totalSeconds, title },
      create: {
        id: practicePaperId,
        title,
        subjectId: topic.subjectId,
        board: s.board,
        grade: s.grade,
        questionIds,
        totalMarks,
        totalSeconds,
        mode: 'PRACTICE' as const,
        timerMode: 'ADVISORY' as const,
        createdBy: req.user!.id,
      },
    });

    const session = await prisma.studentPaper.create({
      data: { tenantId: req.tenant!.id, studentId: req.user!.id, paperId: paper.id },
    });

    // Same projection as exams: hints, theory and video never ship up front.
    ok(
      res,
      {
        session,
        topic,
        questions: questions.map((q) => stripQuestionForExam(q as unknown as Record<string, unknown>)),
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

/** POST /api/v1/practice/sessions/:sessionId/attempts */
practiceRouter.post(
  '/sessions/:sessionId/attempts',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Finish onboarding to set your board and grade first.');

    const parsed = practiceAttempt.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid attempt payload.');

    const session = await prisma.studentPaper.findUnique({
      where: { id: param(req, 'sessionId') },
    });
    if (!session || session.studentId !== req.user!.id) return fail(res, 404, 'Session not found.');

    const question = await prisma.question.findUnique({ where: { id: parsed.data.questionId } });
    if (!question) return fail(res, 404, 'Question not found.');

    if (parsed.data.answerMethod !== 'OPTION' || question.type !== 'MCQ') {
      return fail(res, 400, 'Practice grading supports MCQ only.');
    }

    const isCorrect = Number(parsed.data.answer) === question.correctOptionIdx;
    // The same bin mapping as an exam, but as a single immediate attempt.
    const decision = assignBin(
      { attemptIndex: 1, isCorrect, secondsTaken: parsed.data.secondsTaken },
      { allocatedSeconds: question.allocatedSeconds, maxMarks: question.maxMarks },
    );
    const bin: BinColor = isCorrect ? (decision.bin ?? 'GREEN') : 'PINK';

    // Upsert on (sessionId, questionId): a double-submit overwrites — latest
    // verdict wins — rather than duplicating rows and skewing mastery.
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

    // Support is revealed only AFTER a wrong attempt, never in the initial
    // payload. Practice is single-attempt, so a wrong answer unlocks everything
    // the exam ladder would eventually give.
    const support = isCorrect
      ? null
      : revealSupportContent(question as unknown as Record<string, unknown>, [
          'tipsText',
          'theoryRef',
          'videoRef',
        ]);

    ok(res, { isCorrect, bin, support });
  }),
);

/** GET /api/v1/practice/formulas — theory refs for recently failed subtopics. */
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

    // Most recent failure per subtopic, keeping a theory ref where present.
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

/** GET /api/v1/practice/common-errors */
practiceRouter.get(
  '/common-errors',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Finish onboarding to set your board and grade first.');

    const failures = await prisma.questionResult.findMany({
      where: {
        studentPaper: { studentId: req.user!.id },
        finalBin: { in: FAIL_BINS },
        question: { board: s.board, grade: s.grade },
      },
      select: {
        question: { select: { commonErrors: true, subtopic: { select: { id: true, name: true } } } },
      },
    });

    const bySubtopic = new Map<
      string,
      { subtopicId: string; subtopicName: string; errors: Map<string, number> }
    >();
    for (const failure of failures) {
      const subtopic = failure.question.subtopic;
      const agg =
        bySubtopic.get(subtopic.id) ??
        { subtopicId: subtopic.id, subtopicName: subtopic.name, errors: new Map<string, number>() };
      for (const entry of (failure.question.commonErrors as unknown[]) ?? []) {
        const description =
          typeof entry === 'object' && entry && 'description' in entry
            ? String((entry as { description: unknown }).description)
            : String(entry);
        agg.errors.set(description, (agg.errors.get(description) ?? 0) + 1);
      }
      bySubtopic.set(subtopic.id, agg);
    }

    ok(
      res,
      [...bySubtopic.values()].map((agg) => ({
        subtopicId: agg.subtopicId,
        subtopicName: agg.subtopicName,
        errors: [...agg.errors.entries()]
          .map(([description, frequency]) => ({ description, frequency }))
          .sort((a, b) => b.frequency - a.frequency)
          .slice(0, 5),
      })),
    );
  }),
);

/**
 * GET /api/v1/practice/subtopics/:id/resources
 *
 * Deliberately NARROWER than the full assist-field reveal: only `theoryRef` and
 * `videoRef` (background material) are exposed. `tipsText`, `workedExamples`,
 * `markingScheme` and `commonErrors` stay gated behind an actual wrong attempt.
 * Home is a browse-to-learn surface, not a backdoor around the hint ladder.
 */
practiceRouter.get(
  '/subtopics/:id/resources',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Finish onboarding to set your board and grade first.');

    // The id may be any year's sub-topic; its material is the concept's.
    const subtopics = await subtopicConcepts(prisma, [param(req, 'id')]);
    const questions = subtopics.length
      ? await prisma.question.findMany({
          where: { ...questionsUnderWhere(subtopics), board: s.board, grade: s.grade },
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

/** GET /api/v1/practice/progress — separate from exam bins, by design. */
practiceRouter.get(
  '/progress',
  asyncHandler(async (req, res) => {
    const results = await prisma.practiceResult.findMany({
      where: { studentId: req.user!.id },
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
