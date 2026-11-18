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
  type TopicCommonErrorsDTO,
} from '@cwy/config/contracts';
import {
  PRACTICE_TOPIC_PAPER_PREFIX,
  assignBin,
  confidenceBandsFor,
  revealSupportContent,
  stripQuestionForExam,
  NEW_SITTING_JOURNEY,
} from '@cwy/core';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { questionInOpenSitting, questionOnUnsatTeacherPaper, studentScope } from '../lib/access';
import { fail, ok } from '../lib/envelope';
import { withPictures } from '../lib/questionImages';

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
            // Only types supported by the exam ladder.
            type: { in: [...ENABLED_QUESTION_TYPES] },
            ...questionsUnderWhere(subtopics),
          },
          orderBy: { frequencyCount: 'desc' },
        })
      : [];
    if (questions.length === 0) return fail(res, 400, 'No questions available for this topic.');

    // A practice session is a REUSABLE Paper (deterministic id, upserted) plus a
    // fresh StudentPaper. Reusing the paper avoids unbounded Paper growth on every
    // practice start; session history still lives in the StudentPaper rows.
    //
    // The id names everything that decides the question list, because the
    // upsert below rewrites it under every OPEN sitting on that paper. A
    // school's paper carries its tenant (which sub-topics it skips), and a
    // sub-topic practice carries the sub-topic — otherwise one student starting
    // "Euclid's lemma" swapped the questions out from under a classmate halfway
    // through "HCF and LCM" of the same topic. The first-party whole-topic id is
    // unchanged so its existing rows are reused.
    const scope = parsed.data.subtopicId ? `${topic.id}_${parsed.data.subtopicId}` : topic.id;
    const practicePaperId = (
      req.tenant!.type === 'SCHOOL'
        ? `${PRACTICE_TOPIC_PAPER_PREFIX}${req.tenant!.id}_${s.board}_${s.grade}_${scope}`
        : `${PRACTICE_TOPIC_PAPER_PREFIX}${s.board}_${s.grade}_${scope}`
    ).toLowerCase();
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
        // A school's practice paper is built from its own selection (and maybe
        // its own bank), so it belongs to it. Left GLOBAL, any workspace could
        // open it by id.
        ...(req.tenant!.type === 'SCHOOL'
          ? { visibility: 'TENANT' as const, ownerTenantId: req.tenant!.id }
          : {}),
        createdBy: req.user!.id,
      },
    });

    // Answered on the exam ladder, so it runs the same journey as an exam.
    const session = await prisma.studentPaper.create({
      data: {
        tenantId: req.tenant!.id,
        studentId: req.user!.id,
        paperId: paper.id,
        journey: NEW_SITTING_JOURNEY,
      },
    });

    // Same projection as exams: hints, theory and video never ship up front.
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

/** POST /api/v1/practice/sessions/:sessionId/attempts */
practiceRouter.post(
  '/sessions/:sessionId/attempts',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Finish onboarding to set your board and grade first.');

    const parsed = practiceAttempt.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid attempt payload.');

    // Tenant in the lookup, and the paper with it: the question must be one
    // this session actually set.
    const session = await prisma.studentPaper.findFirst({
      where: { id: param(req, 'sessionId'), tenantId: req.tenant!.id },
      include: { paper: { select: { questionIds: true } } },
    });
    if (!session || session.studentId !== req.user!.id) return fail(res, 404, 'Session not found.');
    if (!session.paper.questionIds.includes(parsed.data.questionId)) {
      return fail(res, 404, 'Question not found.');
    }

    // Visibility again, not just membership of the paper: a paper's list is not
    // proof the question is this workspace's to grade.
    const question = await prisma.question.findFirst({
      where: { id: parsed.data.questionId, ...visibleTo(req.tenant!.id) },
    });
    if (!question) return fail(res, 404, 'Question not found.');

    if (parsed.data.answerMethod !== 'OPTION' || question.type !== 'MCQ') {
      return fail(res, 400, 'Practice grading supports MCQ only.');
    }

    // Graded on the spot with no ladder — so never a question that a paper the
    // student has open is still asking. This session's own paper included,
    // unless it is a drill: a practice-by-topic sitting is answered on the
    // exam ladder, and this route would be a free look at its answers.
    if (await questionInOpenSitting(req.tenant!.id, req.user!.id, question.id)) {
      return fail(res, 409, 'Finish the paper this question is in first.');
    }
    if (await questionOnUnsatTeacherPaper(req.tenant!.id, req.user!.id, question.id)) {
      return fail(res, 409, 'This question is on a paper your teacher set. Answer it there first.');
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
          'videos',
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

/**
 * GET /api/v1/practice/topics/:topicId/common-errors
 *
 * What students at THIS school most often get wrong in one Practice topic — the
 * summary the nightly `common-errors` job writes from the school's own
 * practice-by-topic attempts (packages/core/src/commonErrors.ts). Read only:
 * nothing here calls the model, so a briefing never waits on one.
 *
 * The topic must be one the school offers, the same as starting a session on
 * it; the summary is read by (tenant, concept), so another school's is never
 * found. An empty list with `refreshedAt: null` is the honest "not enough
 * practice yet" state, not an error.
 */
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

    // Re-parsed on the way out: a row written by anything but the job is kept
    // off a student's screen rather than half-rendered.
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

/** GET /api/v1/practice/progress — separate from exam bins, by design. */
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
