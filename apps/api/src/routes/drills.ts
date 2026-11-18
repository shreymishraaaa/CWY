import { Router } from 'express';
import { z } from 'zod';
import { prisma, visibleTo } from '@cwy/db';
import type { Board, BinColor, Grade } from '@cwy/config';
import { stripQuestionForExam } from '@cwy/core';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { DRILL_PAPER_PREFIX, questionOnUnsatTeacherPaper, studentScope } from '../lib/access';
import { fail, ok } from '../lib/envelope';
import { withPictures } from '../lib/questionImages';

export const drillsRouter: Router = Router();
drillsRouter.use(requireAuth, requireTenantContext);

const WEAK_BINS: BinColor[] = ['ORANGE', 'PINK'];
/** Structural/bookkeeping tags that aren't "concepts" to drill on. */
function isStructural(tag: string): boolean {
  return (
    tag === 'pyq' ||
    tag === 'practice-mcq' ||
    tag === 'icse-isc-seed' ||
    ['easy', 'medium', 'hard'].includes(tag) ||
    tag.startsWith('year-') ||
    tag.startsWith('seed:') ||
    tag.startsWith('sq:')
  );
}

async function weakTagCounts(studentId: string, board: Board, grade: Grade): Promise<{ tag: string; count: number }[]> {
  const results = await prisma.questionResult.findMany({
    where: { studentPaper: { studentId }, finalBin: { in: WEAK_BINS }, question: { board, grade } },
    select: { question: { select: { tags: true } } },
  });
  const counts = new Map<string, number>();
  for (const r of results) {
    for (const tag of r.question.tags) {
      if (!isStructural(tag)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count);
}

// GET /api/v1/drills/weak-tags — the student's weak concept tags, most-missed first.
drillsRouter.get(
  '/weak-tags',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Student board/grade missing from token.');
    return ok(res, await weakTagCounts(req.user!.id, s.board, s.grade));
  }),
);

const startBody = z.object({
  tags: z.array(z.string().min(1).max(60)).max(20).optional(),
  limit: z.number().int().min(3).max(20).optional(),
});

// POST /api/v1/drills/start { tags?, limit? } — build a weak-area drill session.
drillsRouter.post(
  '/start',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Student board/grade missing from token.');
    const parsed = startBody.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 'Invalid drill payload.');
    const limit = parsed.data.limit ?? 10;

    let tags = parsed.data.tags;
    if (!tags || tags.length === 0) {
      tags = (await weakTagCounts(req.user!.id, s.board, s.grade)).slice(0, 8).map((t) => t.tag);
    }
    if (tags.length === 0) {
      return fail(res, 400, 'No weak areas yet — take a paper or the diagnostic first.');
    }

    // Exclude questions the student has already mastered (GREEN/PURPLE card).
    const mastered = await prisma.taskCard.findMany({
      where: {
        tenantId: req.tenant!.id,
        studentId: req.user!.id,
        currentBin: { in: ['GREEN', 'PURPLE'] },
      },
      select: { questionId: true },
    });
    const masteredIds = new Set(mastered.map((c) => c.questionId));

    const candidates = await prisma.question.findMany({
      where: {
        board: s.board,
        grade: s.grade,
        type: 'MCQ',
        correctOptionIdx: { not: null },
        tags: { hasSome: tags },
        // The tags are the client's. Without this, `tags: ['authored']` drew
        // every school's private questions into a drill graded on the spot.
        ...visibleTo(req.tenant!.id),
      },
      orderBy: { frequencyCount: 'desc' },
      take: 60,
    });
    const unmastered = candidates.filter((q) => !masteredIds.has(q.id));
    // The practice grader refuses these; offering them would set a drill the
    // student cannot answer.
    const withheld = new Set<string>();
    for (const q of unmastered) {
      if (q.ownerTenantId !== req.tenant!.id) continue;
      if (await questionOnUnsatTeacherPaper(req.tenant!.id, req.user!.id, q.id)) withheld.add(q.id);
    }
    const chosen = unmastered.filter((q) => !withheld.has(q.id)).slice(0, limit);
    if (chosen.length === 0) return fail(res, 400, 'No drill questions available for these tags right now.');

    const subject = await prisma.subject.findFirst({
      where: { name: 'Mathematics', board: s.board, grade: s.grade },
      select: { id: true },
    });
    if (!subject) return fail(res, 404, 'No subject configured for your board/grade.');

    // Reusable PRACTICE paper per student, workspace and cohort — deterministic,
    // so a student's drills reuse one row. It was once one row per (board,
    // grade) for the whole platform: every start rewrote the questions under
    // everyone else's open drill, and any workspace could read by id whatever
    // the last caller had put in it.
    const id =
      `${DRILL_PAPER_PREFIX}${req.tenant!.id}_${req.user!.id}_${s.board}_${s.grade}`.toLowerCase();
    const data = {
      title: 'Drill · weak concepts',
      subjectId: subject.id,
      board: s.board,
      grade: s.grade,
      questionIds: chosen.map((q) => q.id),
      totalMarks: chosen.reduce((a, q) => a + q.maxMarks, 0),
      totalSeconds: chosen.reduce((a, q) => a + q.allocatedSeconds, 0),
      mode: 'PRACTICE' as const,
      timerMode: 'ADVISORY' as const,
      createdBy: req.user!.id,
      visibility: 'TENANT' as const,
      ownerTenantId: req.tenant!.id,
    };
    const paper = await prisma.paper.upsert({
      where: { id },
      update: { questionIds: data.questionIds, totalMarks: data.totalMarks, totalSeconds: data.totalSeconds, title: data.title },
      create: { id, ...data },
    });
    const session = await prisma.studentPaper.create({ data: { tenantId: req.tenant!.id, studentId: req.user!.id, paperId: paper.id } });

    // Reuses POST /practice/sessions/:sessionId/attempts for grading, which
    // reveals the hint after a wrong attempt — so strip assist fields here too.
    const questions = await withPictures(chosen.map(stripQuestionForExam));
    return ok(res, { session, tags, questions }, 201);
  }),
);
