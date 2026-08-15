import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import { boardGradeQuery, zBoard, zGrade } from '@cwy/config/contracts';
import { stripQuestionForExam } from '@cwy/core';
import { requireAuth, requireRole } from '../middleware/auth';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';

/**
 * Curriculum and paper reads.
 *
 * Every question that leaves this router goes through `stripQuestionForExam`,
 * which removes the answer key AND the learning-support fields. Hints, theory and
 * video are revealed only as the attempt ladder unlocks them, never in an initial
 * payload.
 *
 * This router owns several top-level paths rather than one prefix, which is why
 * `app.ts` mounts it last among the `/api/v1` routers.
 */
export const questionsRouter: Router = Router();

// ─────────────── Subjects / topics / subtopics ───────────────

/** GET /api/v1/subjects?board=&grade= */
questionsRouter.get(
  '/subjects',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = boardGradeQuery.safeParse(req.query);
    if (!parsed.success) {
      return fail(
        res,
        400,
        'Invalid or missing board/grade. board ∈ {ICSE,CBSE}, grade ∈ {TEN,TWELVE}.',
      );
    }
    const { board, grade } = parsed.data;
    ok(
      res,
      await prisma.subject.findMany({ where: { board, grade }, orderBy: { name: 'asc' } }),
    );
  }),
);

/** GET /api/v1/topics?subjectId=&board=&grade= */
questionsRouter.get(
  '/topics',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = boardGradeQuery.extend({ subjectId: z.string().min(1) }).safeParse(req.query);
    if (!parsed.success) {
      return fail(res, 400, 'Invalid query. Require subjectId, board and grade.');
    }
    const { subjectId, board, grade } = parsed.data;
    // Scoped through the subject's board+grade, so cross-board leakage is
    // impossible even with a subjectId from another cohort.
    ok(
      res,
      await prisma.topic.findMany({
        where: { subjectId, subject: { board, grade } },
        orderBy: { order: 'asc' },
      }),
    );
  }),
);

/** GET /api/v1/subtopics?topicId=&board=&grade= */
questionsRouter.get(
  '/subtopics',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = boardGradeQuery.extend({ topicId: z.string().min(1) }).safeParse(req.query);
    if (!parsed.success) {
      return fail(res, 400, 'Invalid query. Require topicId, board and grade.');
    }
    const { topicId, board, grade } = parsed.data;

    const subtopics = await prisma.subTopic.findMany({
      where: { topicId, topic: { subject: { board, grade } } },
      orderBy: { name: 'asc' },
      include: { questions: { where: { board, grade }, select: { frequencyCount: true } } },
    });

    // Weightage: how often questions from this subtopic have appeared in past
    // board papers, summed across its questions.
    ok(
      res,
      subtopics.map(({ questions, ...subtopic }) => ({
        ...subtopic,
        frequencyCount: questions.reduce((total, q) => total + q.frequencyCount, 0),
      })),
    );
  }),
);

// ─────────────────────────── Questions ───────────────────────────

/** GET /api/v1/questions/:id */
questionsRouter.get(
  '/questions/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const question = await prisma.question.findUnique({ where: { id: param(req, 'id') } });
    if (!question) return fail(res, 404, 'Question not found.');
    ok(res, stripQuestionForExam(question as unknown as Record<string, unknown>));
  }),
);

/**
 * GET /api/v1/questions/:id/parent
 *
 * The enriched, fully-worked "parent" question for a companion practice MCQ,
 * linked by the `seed:<id>` ↔ `sq:<id>` tag pair.
 *
 * GUARDED: the worked solution is revealed only AFTER the student has attempted
 * the companion, so this can never be used to peek at an exam answer.
 */
questionsRouter.get(
  '/questions/:id/parent',
  requireAuth,
  asyncHandler(async (req, res) => {
    const companion = await prisma.question.findUnique({
      where: { id: param(req, 'id') },
      select: { id: true, tags: true, board: true, grade: true },
    });
    if (!companion) return fail(res, 404, 'Question not found.');

    const seedTag = companion.tags.find((tag) => tag.startsWith('seed:'));
    if (!seedTag) return ok(res, { parent: null });

    const studentId = req.user!.id;
    const [practiced, attempted] = await Promise.all([
      prisma.practiceResult.count({ where: { studentId, questionId: companion.id } }),
      prisma.attempt.count({
        where: { questionId: companion.id, studentPaper: { studentId } },
      }),
    ]);
    if (practiced === 0 && attempted === 0) {
      return fail(res, 403, 'Attempt this question first to unlock the full worked solution.');
    }

    const sqTag = `sq:${seedTag.slice('seed:'.length)}`;
    const parent = await prisma.question.findFirst({
      where: { tags: { has: sqTag }, board: companion.board, grade: companion.grade },
      select: {
        id: true,
        prompt: true,
        correctAnswer: true,
        workedExamples: true,
        markingScheme: true,
        tipsText: true,
        theoryRef: true,
        maxMarks: true,
        difficulty: true,
        tags: true,
      },
    });
    if (!parent) return ok(res, { parent: null });
    ok(res, { parent: { ...parent, text: parent.prompt } });
  }),
);

/**
 * POST /api/v1/questions/:id/report — a student flags a quality issue.
 *
 * De-duped to one OPEN report per (question, student), so a frustrated student
 * cannot flood the moderation queue.
 */
const REPORT_REASONS = ['wrong_answer', 'typo', 'unclear', 'off_syllabus', 'other'] as const;
const reportBody = z.object({
  reason: z.enum(REPORT_REASONS),
  note: z.string().max(500).optional(),
});

questionsRouter.post(
  '/questions/:id/report',
  requireAuth,
  rateLimit({ windowMs: 60_000, max: 10, label: 'report', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = reportBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'A valid reason is required.');

    const question = await prisma.question.findUnique({
      where: { id: param(req, 'id') },
      select: { id: true, board: true, grade: true },
    });
    if (!question) return fail(res, 404, 'Question not found.');

    const studentId = req.user!.id;
    const existing = await prisma.questionReport.findFirst({
      where: { questionId: question.id, studentId, status: 'OPEN' },
    });
    if (existing) return ok(res, { reported: true, deduped: true });

    await prisma.questionReport.create({
      data: {
        questionId: question.id,
        studentId,
        board: question.board,
        grade: question.grade,
        reason: parsed.data.reason,
        note: parsed.data.note ?? null,
      },
    });
    ok(res, { reported: true }, 201);
  }),
);

/**
 * GET /api/v1/questions/:id/examples — worked examples for this subtopic.
 *
 * Lived in the practice router before, which forced that router to mount at a
 * bare prefix. Worked examples are a question concern, so it belongs here.
 *
 * Supplements from sibling questions and authored scaffold levels when the
 * question's own set is thin, because three examples is the useful minimum.
 */
questionsRouter.get(
  '/questions/:id/examples',
  requireAuth,
  asyncHandler(async (req, res) => {
    const question = await prisma.question.findUnique({
      where: { id: param(req, 'id') },
      select: { subtopicId: true, workedExamples: true },
    });
    if (!question) return fail(res, 404, 'Question not found.');

    const examples: unknown[] = [...((question.workedExamples as unknown[]) ?? [])];
    if (examples.length < 3) {
      const [siblings, scaffolds] = await Promise.all([
        prisma.question.findMany({
          where: { subtopicId: question.subtopicId },
          select: { workedExamples: true },
        }),
        prisma.scaffoldLevel.findMany({
          where: { subtopicId: question.subtopicId },
          select: { workedExamples: true },
        }),
      ]);
      for (const sibling of siblings) {
        examples.push(...((sibling.workedExamples as unknown[]) ?? []));
      }
      for (const scaffold of scaffolds) {
        examples.push(...((scaffold.workedExamples as unknown[]) ?? []));
      }
    }
    ok(res, examples.slice(0, 6));
  }),
);

// ───────────────────────────── Papers ─────────────────────────────

const createPaperSchema = z.object({
  title: z.string().min(1),
  subjectId: z.string().min(1),
  board: zBoard,
  grade: zGrade,
  questionIds: z.array(z.string().min(1)).min(1),
  totalMarks: z.number().nonnegative(),
  totalSeconds: z.number().int().positive(),
  timerMode: z.enum(['ADVISORY', 'ENFORCED']).optional(),
  mode: z.enum(['EXAM', 'PRACTICE', 'MINI_TEST']).optional(),
  topicFilter: z.string().optional(),
});

/** POST /api/v1/papers — teachers and admins only. */
questionsRouter.post(
  '/papers',
  requireAuth,
  requireRole('TEACHER', 'ADMIN'),
  asyncHandler(async (req, res) => {
    const parsed = createPaperSchema.safeParse(req.body);
    if (!parsed.success) {
      return fail(
        res,
        400,
        `Invalid paper payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }
    const body = parsed.data;

    const subject = await prisma.subject.findUnique({ where: { id: body.subjectId } });
    if (!subject) return fail(res, 400, 'subjectId does not exist.');
    if (subject.board !== body.board || subject.grade !== body.grade) {
      return fail(res, 400, 'Paper board/grade must match the subject board/grade.');
    }

    // A subject-bound teacher may only author within their own subject.
    if (req.user!.role === 'TEACHER' && req.user!.subject && subject.name !== req.user!.subject) {
      return fail(res, 403, `Your account is limited to ${req.user!.subject} papers.`);
    }

    // Every referenced question must exist and share the paper's board+grade.
    const questions = await prisma.question.findMany({
      where: { id: { in: body.questionIds } },
      select: { id: true, board: true, grade: true },
    });
    if (questions.length !== body.questionIds.length) {
      return fail(res, 400, 'One or more questionIds do not exist.');
    }
    const mismatch = questions.find((q) => q.board !== body.board || q.grade !== body.grade);
    if (mismatch) {
      return fail(res, 400, `Question ${mismatch.id} board/grade does not match the paper.`);
    }

    const paper = await prisma.paper.create({
      data: {
        title: body.title,
        subjectId: body.subjectId,
        board: body.board,
        grade: body.grade,
        questionIds: body.questionIds,
        totalMarks: body.totalMarks,
        totalSeconds: body.totalSeconds,
        timerMode: body.timerMode ?? 'ADVISORY',
        mode: body.mode ?? 'EXAM',
        topicFilter: body.topicFilter,
        createdBy: req.user!.id,
      },
    });
    logger.info('Paper created', { paperId: paper.id, by: req.user!.id });
    ok(res, paper, 201);
  }),
);

/**
 * GET /api/v1/papers?board=&grade=&pyq=&source=
 *
 * Paper summaries with no questions. Drives the Exam Mode picker and the
 * dashboard's "From your teachers" card.
 */
questionsRouter.get(
  '/papers',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = boardGradeQuery
      .extend({
        pyq: z.enum(['true', 'false']).optional(),
        source: z.enum(['teacher']).optional(),
      })
      .safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Invalid query. Require board and grade.');
    const { board, grade, pyq, source } = parsed.data;

    if (source === 'teacher') {
      // School-scoped: a teacher's uploaded paper is discoverable only by
      // students at the SAME school. A student with no school set sees none
      // rather than everything, and papers with no school stamped are excluded
      // too — those remain reachable through Homework, which targets specific
      // students directly.
      const studentSchool = req.user!.school;
      if (!studentSchool) return ok(res, []);

      const papers = await prisma.paper.findMany({
        where: { board, grade, source: 'TEACHER_UPLOAD', school: studentSchool },
        select: {
          id: true,
          title: true,
          mode: true,
          totalMarks: true,
          totalSeconds: true,
          questionIds: true,
          createdAt: true,
          subject: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      });

      // The caller's latest attempt per paper → Start / Resume / View report.
      const sessions = await prisma.studentPaper.findMany({
        where: { studentId: req.user!.id, paperId: { in: papers.map((p) => p.id) } },
        orderBy: { startedAt: 'desc' },
        select: { id: true, paperId: true, status: true },
      });
      const latestByPaper = new Map<string, { studentPaperId: string; status: string }>();
      for (const session of sessions) {
        if (!latestByPaper.has(session.paperId)) {
          latestByPaper.set(session.paperId, {
            studentPaperId: session.id,
            status: session.status,
          });
        }
      }

      return ok(
        res,
        papers.map(({ questionIds, subject, ...paper }) => ({
          ...paper,
          questionCount: questionIds.length,
          subjectName: subject.name,
          attempt: latestByPaper.get(paper.id) ?? null,
        })),
      );
    }

    const papers = await prisma.paper.findMany({
      where: {
        board,
        grade,
        ...(pyq === 'true'
          ? { examYear: { not: null } }
          : pyq === 'false'
            ? { examYear: null }
            : {}),
      },
      select: {
        id: true,
        title: true,
        examYear: true,
        mode: true,
        totalMarks: true,
        totalSeconds: true,
        questionIds: true,
        createdAt: true,
      },
      orderBy: [{ examYear: 'desc' }, { createdAt: 'desc' }],
    });

    // Ship the count, not the ids.
    ok(
      res,
      papers.map(({ questionIds, ...paper }) => ({
        ...paper,
        questionCount: questionIds.length,
      })),
    );
  }),
);

/** GET /api/v1/papers/:id — the paper plus its ordered questions. */
questionsRouter.get(
  '/papers/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const paper = await prisma.paper.findUnique({ where: { id: param(req, 'id') } });
    if (!paper) return fail(res, 404, 'Paper not found.');

    const questions = await prisma.question.findMany({
      where: { id: { in: paper.questionIds } },
    });

    // Preserve the paper's declared order, and strip for exam delivery.
    const byId = new Map(questions.map((q) => [q.id, q]));
    const ordered = paper.questionIds
      .map((id) => byId.get(id))
      .filter((q): q is NonNullable<typeof q> => Boolean(q))
      .map((q) => stripQuestionForExam(q as unknown as Record<string, unknown>));

    ok(res, { paper, questions: ordered });
  }),
);
