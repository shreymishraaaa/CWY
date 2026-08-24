import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import { zBoard, zGrade } from '@cwy/config/contracts';
import { generateMcqHints } from '@cwy/core/ai';
import { requireAuth, requireTenantContext, requireCapability } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';

export const contentRouter: Router = Router();
contentRouter.use(requireAuth);
// Every content route is tenant-scoped. Reports are moderated by their own
// capability, while the question bank below is CWY-owned and platform-only.
contentRouter.use(requireTenantContext);

// ─────────────────────────── Moderation: reports ───────────────────────────

// GET /api/v1/admin/reports?status=OPEN — queue with question context (the key
// is included so the reviewer can judge the report; this route is role-gated).
contentRouter.get(
  '/reports',
  requireCapability('moderate:reports'),
  asyncHandler(async (req, res) => {
    const statusParse = z.enum(['OPEN', 'RESOLVED', 'DISMISSED']).safeParse(req.query.status);
    const status = statusParse.success ? statusParse.data : 'OPEN';

    const reports = await prisma.questionReport.findMany({
      where: { tenantId: req.tenant!.id, status },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const qids = [...new Set(reports.map((r) => r.questionId))];
    const questions = await prisma.question.findMany({
      where: { id: { in: qids } },
      select: {
        id: true,
        type: true,
        prompt: true,
        options: true,
        correctOptionIdx: true,
        correctAnswer: true,
        subtopic: { select: { name: true, topic: { select: { name: true } } } },
      },
    });
    const byId = new Map(questions.map((q) => [q.id, q]));
    const dto = reports.map((r) => ({ ...r, question: byId.get(r.questionId) ?? null }));
    return ok(res, dto);
  }),
);

const resolveBody = z.object({
  status: z.enum(['RESOLVED', 'DISMISSED']),
  resolutionNote: z.string().max(500).optional(),
});

// PATCH /api/v1/admin/reports/:id — resolve or dismiss a report.
contentRouter.patch(
  '/reports/:id',
  requireCapability('moderate:reports'),
  asyncHandler(async (req, res) => {
    const parsed = resolveBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'status must be RESOLVED or DISMISSED.');
    const report = await prisma.questionReport.findFirst({
      where: { id: param(req, 'id'), tenantId: req.tenant!.id },
    });
    if (!report) return fail(res, 404, 'Report not found.');

    const updated = await prisma.questionReport.update({
      where: { id: report.id },
      data: {
        status: parsed.data.status,
        resolutionNote: parsed.data.resolutionNote ?? null,
        resolvedBy: req.user!.id,
        resolvedAt: new Date(),
      },
    });
    logger.info('Question report resolved', {
      reportId: report.id,
      status: updated.status,
      by: req.user!.id,
    });
    return ok(res, updated);
  }),
);

// ─────────────────────────────── Authoring ───────────────────────────────

const ASSIGN_SECONDS_DEFAULT = {
  MCQ: 60,
  SHORT_DESC: 120,
  MEDIUM_DESC: 240,
  LONG_DESC: 480,
  AUDIO: 120,
};

const createBody = z
  .object({
    subtopicId: z.string().min(1),
    board: zBoard,
    grade: zGrade,
    type: z.enum(['MCQ', 'SHORT_DESC', 'MEDIUM_DESC', 'LONG_DESC', 'AUDIO']),
    prompt: z.string().min(3).max(4000),
    maxMarks: z.number().min(0.5).max(20),
    allocatedSeconds: z.number().int().min(15).max(1200).optional(),
    difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(),
    tags: z.array(z.string().min(1).max(60)).max(20).optional(),
    // CONTRACT: options is a plain string[] — an answer key is `correctOptionIdx`
    // ONLY; never embed correctness metadata inside an option (objects rejected).
    options: z.array(z.string().min(1).max(500)).min(2).max(6).optional(),
    correctOptionIdx: z.number().int().min(0).max(5).optional(),
    correctAnswer: z.string().max(8000).optional(),
    tipsText: z.string().max(2000).optional(),
    strongHintText: z.string().max(2000).optional(),
    markingScheme: z.string().max(4000).optional(),
  })
  .superRefine((d, ctx) => {
    if (d.type === 'MCQ') {
      if (!d.options || d.options.length < 2) {
        ctx.addIssue({ code: 'custom', message: 'An MCQ needs at least 2 options.' });
      }
      if (d.correctOptionIdx === undefined) {
        ctx.addIssue({ code: 'custom', message: 'An MCQ needs correctOptionIdx.' });
      } else if (d.options && d.correctOptionIdx >= d.options.length) {
        ctx.addIssue({ code: 'custom', message: 'correctOptionIdx is out of range.' });
      }
    } else if (!d.correctAnswer || d.correctAnswer.trim().length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'A descriptive question needs a model answer (correctAnswer).',
      });
    }
  });

// POST /api/v1/admin/questions — author a new question (contract-enforced).
contentRouter.post(
  '/questions',
  requireCapability('author:content'),
  asyncHandler(async (req, res) => {
    const parsed = createBody.safeParse(req.body);
    if (!parsed.success)
      return fail(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
    const d = parsed.data;

    const sub = await prisma.subTopic.findFirst({
      where: { id: d.subtopicId, topic: { subject: { board: d.board, grade: d.grade } } },
      select: { id: true, name: true, conceptKey: true },
    });
    if (!sub) return fail(res, 400, 'Sub-topic not found for that board/grade.');

    const isMcq = d.type === 'MCQ';
    const generatedHints = isMcq
      ? await generateMcqHints({
          prompt: d.prompt,
          options: d.options!,
          correctOptionIdx: d.correctOptionIdx!,
          board: d.board,
          grade: d.grade,
        })
      : null;
    const id = `qa_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const created = await prisma.question.create({
      data: {
        id,
        subtopicId: d.subtopicId,
        // Read from the subtopic rather than rebuilt from the request: the two
        // must describe the same node, and only one of them can be authoritative.
        conceptKey: sub.conceptKey,
        board: d.board,
        grade: d.grade,
        type: d.type,
        prompt: d.prompt,
        allocatedSeconds: d.allocatedSeconds ?? ASSIGN_SECONDS_DEFAULT[d.type],
        maxMarks: d.maxMarks,
        difficulty: d.difficulty ?? null,
        tags: [...(d.tags ?? []), 'authored'],
        options: isMcq ? d.options : undefined,
        correctOptionIdx: isMcq ? d.correctOptionIdx : undefined,
        correctAnswer: d.correctAnswer ?? '',
        tipsText: generatedHints?.lightHint ?? d.tipsText ?? null,
        strongHintText: generatedHints?.strongHint ?? d.strongHintText ?? null,
        markingScheme: d.markingScheme ?? null,
        theoryRef: sub.name,
        workedExamples: [],
        commonErrors: [],
        boardYears: [],
        frequencyCount: 1,
      },
    });
    logger.info('Question authored', { id: created.id, by: req.user!.id, type: d.type });
    return ok(res, { id: created.id }, 201);
  }),
);

const editBody = z
  .object({
    prompt: z.string().min(3).max(4000).optional(),
    options: z.array(z.string().min(1).max(500)).min(2).max(6).optional(),
    correctOptionIdx: z.number().int().min(0).max(5).optional(),
    correctAnswer: z.string().max(8000).optional(),
    difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(),
    tags: z.array(z.string().min(1).max(60)).max(30).optional(),
    markingScheme: z.string().max(4000).optional(),
    tipsText: z.string().max(2000).optional(),
    strongHintText: z.string().max(2000).optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'No fields to update.' });

// PATCH /api/v1/admin/questions/:id — edit a question (e.g. fix a reported key).
contentRouter.patch(
  '/questions/:id',
  requireCapability('author:content'),
  asyncHandler(async (req, res) => {
    const parsed = editBody.safeParse(req.body);
    if (!parsed.success)
      return fail(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
    const d = parsed.data;

    const q = await prisma.question.findUnique({ where: { id: param(req, 'id') } });
    if (!q) return fail(res, 404, 'Question not found.');

    // Keep MCQ answer-key consistent if the index/options are being changed.
    if (d.correctOptionIdx !== undefined && q.type === 'MCQ') {
      const opts = (d.options ?? (q.options as unknown as string[] | null) ?? []) as string[];
      if (d.correctOptionIdx >= opts.length)
        return fail(res, 400, 'correctOptionIdx is out of range.');
    }

    const updated = await prisma.question.update({
      where: { id: q.id },
      data: {
        ...(d.prompt !== undefined ? { prompt: d.prompt } : {}),
        ...(d.options !== undefined ? { options: d.options } : {}),
        ...(d.correctOptionIdx !== undefined ? { correctOptionIdx: d.correctOptionIdx } : {}),
        ...(d.correctAnswer !== undefined ? { correctAnswer: d.correctAnswer } : {}),
        ...(d.difficulty !== undefined ? { difficulty: d.difficulty } : {}),
        ...(d.tags !== undefined ? { tags: d.tags } : {}),
        ...(d.markingScheme !== undefined ? { markingScheme: d.markingScheme } : {}),
        ...(d.tipsText !== undefined ? { tipsText: d.tipsText } : {}),
        ...(d.strongHintText !== undefined ? { strongHintText: d.strongHintText } : {}),
      },
    });
    logger.info('Question edited', { id: updated.id, by: req.user!.id });
    return ok(res, { id: updated.id, updated: true });
  }),
);

// GET /api/v1/admin/questions?board=&grade=&subtopicId=&authoredOnly=true
contentRouter.get(
  '/questions',
  requireCapability('author:content'),
  asyncHandler(async (req, res) => {
    const parsed = z
      .object({
        board: zBoard,
        grade: zGrade,
        subtopicId: z.string().optional(),
        authoredOnly: z.string().optional(),
      })
      .safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'board and grade are required.');
    const { board, grade, subtopicId, authoredOnly } = parsed.data;

    const questions = await prisma.question.findMany({
      where: {
        board,
        grade,
        ...(subtopicId ? { subtopicId } : {}),
        ...(authoredOnly === 'true' ? { id: { startsWith: 'qa_' } } : {}),
      },
      select: {
        id: true,
        type: true,
        prompt: true,
        maxMarks: true,
        difficulty: true,
        tags: true,
        subtopic: { select: { name: true, topic: { select: { name: true } } } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return ok(res, questions);
  }),
);
