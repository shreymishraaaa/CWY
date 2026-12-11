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
import {
  classPapersReaching,
  currentClassesOf,
  QUESTION_BANK_PAPER_PREFIX,
  stripQuestionForExam,
} from '@cwy/core';
import { requireAuth, requireTenantContext, requireCapability } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { questionInOpenSitting } from '../lib/access';
import { fail, ok } from '../lib/envelope';
import { withPictures } from '../lib/questionImages';

export const questionsRouter: Router = Router();

const questionGuards = [requireAuth, requireTenantContext] as const;

async function audienceOf(tenantId: string, membershipId: string) {
  const rooms = await currentClassesOf(tenantId, membershipId);
  return {
    OR: [{ classroomId: null }, ...(rooms.length ? [classPapersReaching(rooms)] : [])],
  };
}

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
    ok(
      res,
      await prisma.subject.findMany({
        where: { board, grade, ...offeredSubjectWhere(req.tenant!) },
        orderBy: { name: 'asc' },
      }),
    );
  }),
);

questionsRouter.get(
  '/topics',
  ...questionGuards,
  asyncHandler(async (req, res) => {
    const parsed = boardGradeQuery.extend({ subjectId: z.string().min(1) }).safeParse(req.query);
    if (!parsed.success) {
      return fail(res, 400, 'Invalid query. Require subjectId, board and grade.');
    }
    const { subjectId, board, grade } = parsed.data;
    ok(
      res,
      await prisma.topic.findMany({
        where: { subjectId, subject: { board, grade }, ...offeredTopicWhere(req.tenant!) },
        orderBy: { order: 'asc' },
      }),
    );
  }),
);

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
    if (await questionInOpenSitting(req.tenant!.id, studentId, parent.id)) {
      return fail(res, 409, 'Finish the paper this question is in first.');
    }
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

    const assigned = req.membership!.subjects;
    if (req.membership!.role === 'TEACHER') {
      if (assigned.length === 0) {
        return fail(res, 403, 'Your account has no subject assigned yet.');
      }
      if (!assigned.includes(subject.name)) {
        return fail(res, 403, `Your account is limited to ${assigned.join(', ')}.`);
      }
    }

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
      const papers = await prisma.paper.findMany({
        where: {
          board,
          grade,
          source: 'TEACHER_UPLOAD',
          withdrawnAt: null,
          visibility: 'TENANT',
          ownerTenantId: req.tenant!.id,
          ...(await audienceOf(req.tenant!.id, req.membership!.id)),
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
        withdrawnAt: null,
        AND: [visibleTo(req.tenant!.id), await audienceOf(req.tenant!.id, req.membership!.id)],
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

    ok(
      res,
      papers.map(({ questionIds, ...paper }) => ({
        ...paper,
        questionCount: questionIds.length,
      })),
    );
  }),
);

questionsRouter.get(
  '/papers/:id',
  ...questionGuards,
  asyncHandler(async (req, res) => {
    const paper = await prisma.paper.findFirst({
      where: {
        id: param(req, 'id'),
        AND: [
          visibleTo(req.tenant!.id),
          {
            OR: [
              {
                withdrawnAt: null,
                ...(await audienceOf(req.tenant!.id, req.membership!.id)),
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

    const byId = new Map(questions.map((q) => [q.id, q]));
    const ordered = paper.questionIds
      .map((id) => byId.get(id))
      .filter((q): q is NonNullable<typeof q> => Boolean(q))
      .map((q) => stripQuestionForExam(q as unknown as Record<string, unknown>));

    ok(res, { paper, questions: await withPictures(ordered) });
  }),
);
