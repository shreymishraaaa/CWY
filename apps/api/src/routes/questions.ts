import { Router } from 'express';
import { z } from 'zod';
import {
  frequencyByConcept,
  offeredSubTopicWhere,
  offeredSubjectWhere,
  offeredTopicWhere,
  onePerScaffoldLevel,
  prisma,
  visibleTo,
} from '@cwy/db';
import { logger } from '@cwy/config';
import { boardGradeQuery, isEnabledQuestionType, zBoard, zGrade } from '@cwy/config/contracts';
import { QUESTION_BANK_PAPER_PREFIX, stripQuestionForExam } from '@cwy/core';
import { requireAuth, requireTenantContext, requireCapability } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { questionInOpenSitting } from '../lib/access';
import { fail, ok } from '../lib/envelope';
import { withPictures } from '../lib/questionImages';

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

// This router shares /api/v1: guards belong on matched routes so unknown URLs return 404.
const questionGuards = [requireAuth, requireTenantContext] as const;

/**
 * A `where` fragment for "papers this student is actually an audience for".
 *
 * A teacher's paper is set for ONE class. Tenant scoping alone would hand a
 * paper written for 10-A to every Class 10 student in the school, which is not
 * what the teacher did when they chose a classroom. A null classroom is seeded
 * content, or an upload from before classrooms carried one, and reaches the
 * cohort as it always did.
 */
function audienceOf(membershipId: string) {
  return {
    OR: [
      { classroomId: null },
      { classroom: { enrollments: { some: { membershipId, leftAt: null } } } },
    ],
  };
}

// ─────────────── Subjects / topics / subtopics ───────────────

/** GET /api/v1/subjects?board=&grade= */
questionsRouter.get(
  '/subjects',
  ...questionGuards,
  asyncHandler(async (req, res) => {
    const parsed = boardGradeQuery.safeParse(req.query);
    if (!parsed.success) {
      return fail(
        res,
        400,
        'Invalid or missing board/grade: give a board and a grade code, such as board=CBSE&grade=G9.',
      );
    }
    const { board, grade } = parsed.data;
    // A school sees the subjects it offers; see offeredSubjectWhere.
    ok(
      res,
      await prisma.subject.findMany({
        where: { board, grade, ...offeredSubjectWhere(req.tenant!) },
        orderBy: { name: 'asc' },
      }),
    );
  }),
);

/** GET /api/v1/topics?subjectId=&board=&grade= */
questionsRouter.get(
  '/topics',
  ...questionGuards,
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
        where: { subjectId, subject: { board, grade }, ...offeredTopicWhere(req.tenant!) },
        orderBy: { order: 'asc' },
      }),
    );
  }),
);

/** GET /api/v1/subtopics?topicId=&board=&grade= */
questionsRouter.get(
  '/subtopics',
  ...questionGuards,
  asyncHandler(async (req, res) => {
    const parsed = boardGradeQuery.extend({ topicId: z.string().min(1) }).safeParse(req.query);
    if (!parsed.success) {
      return fail(res, 400, 'Invalid query. Require topicId, board and grade.');
    }
    const { topicId, board, grade } = parsed.data;

    const subtopics = await prisma.subTopic.findMany({
      where: {
        topicId,
        AND: [{ topic: { subject: { board, grade } } }, offeredSubTopicWhere(req.tenant!)],
      },
      orderBy: { name: 'asc' },
    });

    // Weightage: how often questions from this subtopic have appeared in past
    // board papers, summed across its questions — every year's questions on
    // the concept, since the bank stays filed under the year it was written in.
    const frequency = await frequencyByConcept(prisma, subtopics, { board, grade });
    ok(
      res,
      subtopics.map((subtopic) => ({
        ...subtopic,
        frequencyCount: frequency.get(subtopic.conceptKey) ?? 0,
      })),
    );
  }),
);

// ─────────────────────────── Questions ───────────────────────────

/** GET /api/v1/questions/:id */
questionsRouter.get(
  '/questions/:id',
  ...questionGuards,
  asyncHandler(async (req, res) => {
    const question = await prisma.question.findFirst({
      where: { id: param(req, 'id'), ...visibleTo(req.tenant!.id) },
    });
    if (!question) return fail(res, 404, 'Question not found.');
    const [pictured] = await withPictures([
      stripQuestionForExam(question as unknown as Record<string, unknown>),
    ]);
    ok(res, pictured);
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
  ...questionGuards,
  asyncHandler(async (req, res) => {
    const companion = await prisma.question.findFirst({
      where: { id: param(req, 'id'), ...visibleTo(req.tenant!.id) },
      select: { id: true, tags: true, board: true, grade: true },
    });
    if (!companion) return fail(res, 404, 'Question not found.');

    const seedTag = companion.tags.find((tag) => tag.startsWith('seed:'));
    if (!seedTag) return ok(res, { parent: null });

    const studentId = req.user!.id;
    const [practiced, attempted] = await Promise.all([
      prisma.practiceResult.count({
        where: { tenantId: req.tenant!.id, studentId, questionId: companion.id },
      }),
      prisma.attempt.count({
        where: { questionId: companion.id, studentPaper: { tenantId: req.tenant!.id, studentId } },
      }),
    ]);
    if (practiced === 0 && attempted === 0) {
      return fail(res, 403, 'Attempt this question first to unlock the full worked solution.');
    }

    if (await questionInOpenSitting(req.tenant!.id, studentId, companion.id)) {
      return fail(res, 409, 'Finish the paper this question is in first.');
    }

    const sqTag = `sq:${seedTag.slice('seed:'.length)}`;
    const parent = await prisma.question.findFirst({
      where: {
        tags: { has: sqTag },
        board: companion.board,
        grade: companion.grade,
        ...visibleTo(req.tenant!.id),
      },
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
    // The companion check above is not enough: seeded full papers are made of
    // parents. Answer the companion, read the parent's worked solution here,
    // then answer the parent in the open paper first time for Green.
    if (await questionInOpenSitting(req.tenant!.id, studentId, parent.id)) {
      return fail(res, 409, 'Finish the paper this question is in first.');
    }
    // Nor before the paper is opened: read the solution now, start the paper,
    // answer first time. A parent that sits on an exam paper is shown only once
    // the student has answered it there.
    const [onPaper, answered] = await Promise.all([
      prisma.paper.count({
        where: {
          questionIds: { has: parent.id },
          mode: { not: 'PRACTICE' },
          ...visibleTo(req.tenant!.id),
        },
      }),
      prisma.questionResult.count({
        where: { questionId: parent.id, studentPaper: { tenantId: req.tenant!.id, studentId } },
      }),
    ]);
    if (onPaper > 0 && answered === 0) return ok(res, { parent: null });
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
  ...questionGuards,
  rateLimit({ windowMs: 60_000, max: 10, label: 'report', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = reportBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'A valid reason is required.');

    const question = await prisma.question.findFirst({
      where: { id: param(req, 'id'), ...visibleTo(req.tenant!.id) },
      select: { id: true, board: true, grade: true },
    });
    if (!question) return fail(res, 404, 'Question not found.');

    const studentId = req.user!.id;
    const existing = await prisma.questionReport.findFirst({
      where: { tenantId: req.tenant!.id, questionId: question.id, studentId, status: 'OPEN' },
    });
    if (existing) return ok(res, { reported: true, deduped: true });

    await prisma.questionReport.create({
      data: {
        tenantId: req.tenant!.id,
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
  ...questionGuards,
  asyncHandler(async (req, res) => {
    const question = await prisma.question.findFirst({
      where: { id: param(req, 'id'), ...visibleTo(req.tenant!.id) },
      select: { subtopicId: true, conceptKey: true, workedExamples: true },
    });
    if (!question) return fail(res, 404, 'Question not found.');

    if (await questionInOpenSitting(req.tenant!.id, req.user!.id, param(req, 'id'))) {
      return fail(res, 409, 'Finish the paper this question is in first.');
    }

    const examples: unknown[] = [...((question.workedExamples as unknown[]) ?? [])];
    if (examples.length < 3) {
      // Siblings by concept: the same sub-topic in any year, not just the row
      // this question happens to be filed under.
      const [siblings, scaffoldRows] = await Promise.all([
        prisma.question.findMany({
          where: { conceptKey: question.conceptKey, ...visibleTo(req.tenant!.id) },
          select: { workedExamples: true },
        }),
        prisma.scaffoldLevel.findMany({
          where: { subtopic: { conceptKey: question.conceptKey } },
        }),
      ]);
      const scaffolds = onePerScaffoldLevel(scaffoldRows, question.subtopicId);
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

/** POST /api/v1/papers — compose a reusable platform paper from authored questions. */
questionsRouter.post(
  '/papers',
  ...questionGuards,
  requireCapability('author:content'),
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

    // A subject-assigned teacher may only author within their assigned subjects.
    // `subjects` is now a list rather than a single bound name — a teacher can
    // legitimately hold Physics and Chemistry — and an empty list means
    // unassigned, which authors nothing rather than everything.
    const assigned = req.membership!.subjects;
    if (req.membership!.role === 'TEACHER') {
      if (assigned.length === 0) {
        return fail(res, 403, 'Your account has no subject assigned yet.');
      }
      if (!assigned.includes(subject.name)) {
        return fail(res, 403, `Your account is limited to ${assigned.join(', ')}.`);
      }
    }

    // Every referenced question must exist and share the paper's board+grade.
    const questions = await prisma.question.findMany({
      where: { id: { in: body.questionIds } },
      select: { id: true, board: true, grade: true, type: true },
    });
    if (questions.length !== body.questionIds.length) {
      return fail(res, 400, 'One or more questionIds do not exist.');
    }
    const mismatch = questions.find((q) => q.board !== body.board || q.grade !== body.grade);
    if (mismatch) {
      return fail(res, 400, `Question ${mismatch.id} board/grade does not match the paper.`);
    }
    const notOffered = questions.find((q) => !isEnabledQuestionType(q.type));
    if (notOffered) {
      return fail(
        res,
        400,
        `Question ${notOffered.id} uses a question type that is not supported in papers.`,
      );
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
  ...questionGuards,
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
      // Tenant-scoped: a teacher's uploaded paper is discoverable only inside
      // the workspace that owns it. The old version compared two self-reported
      // school slug strings; this is a foreign-key match, so a student cannot
      // reach another school's content by typing its name at onboarding.
      const papers = await prisma.paper.findMany({
        where: {
          board,
          grade,
          source: 'TEACHER_UPLOAD',
          withdrawnAt: null,
          visibility: 'TENANT',
          ownerTenantId: req.tenant!.id,
          ...audienceOf(req.membership!.id),
        },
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
        where: {
          tenantId: req.tenant!.id,
          studentId: req.user!.id,
          paperId: { in: papers.map((p) => p.id) },
        },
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
        // Withdrawn papers leave every list; sittings and reports keep working.
        withdrawnAt: null,
        // CWY's shared papers, or this school's own — and of those, only one set
        // for the caller's class. Without both, another school's papers (and
        // another class's) were listed here by title.
        AND: [visibleTo(req.tenant!.id), audienceOf(req.membership!.id)],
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
  ...questionGuards,
  asyncHandler(async (req, res) => {
    // 404 rather than 403 for another tenant's paper: acknowledging that it
    // exists would confirm which paper ids belong to which school.
    //
    // The same audience the list applies, or a sitting the caller already has.
    // Tenant scoping alone served a paper set for 10-A to a 10-B student who
    // had the id, questions and all. A sitting keeps it readable once it is
    // withdrawn or the student has moved class, as the list promises.
    const paper = await prisma.paper.findFirst({
      where: {
        id: param(req, 'id'),
        AND: [
          visibleTo(req.tenant!.id),
          {
            OR: [
              {
                withdrawnAt: null,
                ...audienceOf(req.membership!.id),
                // A bank practice paper has no class, but can hold ONE class's
                // teacher questions: it is read only through its own sitting.
                NOT: { id: { startsWith: QUESTION_BANK_PAPER_PREFIX } },
              },
              { studentPapers: { some: { tenantId: req.tenant!.id, studentId: req.user!.id } } },
            ],
          },
        ],
      },
    });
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

    ok(res, { paper, questions: await withPictures(ordered) });
  }),
);
