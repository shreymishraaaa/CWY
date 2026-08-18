import { Router } from 'express';
import { prisma } from '@cwy/db';
import type { Board, Grade } from '@cwy/config';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { studentScope } from '../lib/access';
import { fail, ok } from '../lib/envelope';

export const diagnosticRouter: Router = Router();
diagnosticRouter.use(requireAuth, requireTenantContext);

const MAX_QUESTIONS = 15;
const paperIdFor = (board: Board, grade: Grade): string => `diagnostic_${board}_${grade}`.toLowerCase();

// POST /api/v1/diagnostic — (re)build the diagnostic paper + start a fresh session.
diagnosticRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Student board/grade missing from token.');

    const subject = await prisma.subject.findFirst({
      where: { name: 'Mathematics', board: s.board, grade: s.grade },
      select: { id: true },
    });
    if (!subject) return fail(res, 404, 'No subject configured for your board/grade.');

    const topics = await prisma.topic.findMany({ where: { subjectId: subject.id }, select: { id: true } });

    // One auto-gradable MCQ per topic, easiest-first, spanning the syllabus.
    const picks: { id: string; maxMarks: number; allocatedSeconds: number }[] = [];
    for (const t of topics) {
      if (picks.length >= MAX_QUESTIONS) break;
      const q = await prisma.question.findFirst({
        where: {
          board: s.board,
          grade: s.grade,
          type: 'MCQ',
          correctOptionIdx: { not: null },
          subtopic: { topicId: t.id },
        },
        orderBy: [{ difficulty: 'asc' }, { frequencyCount: 'desc' }],
        select: { id: true, maxMarks: true, allocatedSeconds: true },
      });
      if (q) picks.push(q);
    }
    if (picks.length < 3) return fail(res, 400, 'Not enough questions to build a diagnostic.');

    const id = paperIdFor(s.board, s.grade);
    const data = {
      title: `Diagnostic · ${s.board} Grade ${s.grade === 'TEN' ? '10' : '12'} Mathematics`,
      subjectId: subject.id,
      board: s.board,
      grade: s.grade,
      questionIds: picks.map((q) => q.id),
      totalMarks: picks.reduce((a, q) => a + q.maxMarks, 0),
      totalSeconds: picks.reduce((a, q) => a + q.allocatedSeconds, 0),
      mode: 'EXAM' as const,
      timerMode: 'ADVISORY' as const,
      createdBy: req.user!.id,
    };
    const paper = await prisma.paper.upsert({
      where: { id },
      update: { questionIds: data.questionIds, totalMarks: data.totalMarks, totalSeconds: data.totalSeconds, title: data.title },
      create: { id, ...data },
    });
    const session = await prisma.studentPaper.create({ data: { tenantId: req.tenant!.id, studentId: req.user!.id, paperId: paper.id } });
    return ok(res, { studentPaperId: session.id, paperId: paper.id, questionCount: picks.length }, 201);
  }),
);

// GET /api/v1/diagnostic/status — has the student completed a diagnostic?
diagnosticRouter.get(
  '/status',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return ok(res, { completed: false });
    const completed = await prisma.studentPaper.count({
      where: { studentId: req.user!.id, paperId: paperIdFor(s.board, s.grade), status: 'submitted' },
    });
    return ok(res, { completed: completed > 0, paperId: paperIdFor(s.board, s.grade) });
  }),
);
