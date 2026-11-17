import { Router } from 'express';
import { prisma, questionsUnderWhere, subjectInYear } from '@cwy/db';
import { gradeLabel, type Board, type Grade } from '@cwy/config';
import { NEW_SITTING_JOURNEY } from '@cwy/core';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { DIAGNOSTIC_PAPER_PREFIX, studentScope } from '../lib/access';
import { fail, ok } from '../lib/envelope';

export const diagnosticRouter: Router = Router();
diagnosticRouter.use(requireAuth, requireTenantContext);

const MAX_QUESTIONS = 15;
const paperIdFor = (board: Board, grade: Grade): string =>
  `${DIAGNOSTIC_PAPER_PREFIX}${board}_${grade}`.toLowerCase();

// POST /api/v1/diagnostic — (re)build the diagnostic paper + start a fresh session.
diagnosticRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const s = studentScope(req);
    if (!s) return fail(res, 400, 'Student board/grade missing from token.');

    // The reader's own year: with a second year cloned, an unscoped findFirst
    // picked either year's Mathematics at random.
    const subject = await prisma.subject.findFirst({
      where: { name: 'Mathematics', board: s.board, grade: s.grade, ...subjectInYear(req.tenant!) },
      select: { id: true },
    });
    if (!subject) return fail(res, 404, 'No subject configured for your board/grade.');

    const topics = await prisma.topic.findMany({
      where: { subjectId: subject.id },
      orderBy: { order: 'asc' },
      select: { id: true, subtopics: { select: { conceptKey: true } } },
    });

    // One auto-gradable MCQ per topic, easiest-first, spanning the syllabus.
    // Questions by concept (the bank is filed under the year it was written
    // in), in ONE query for the whole subject rather than one per topic. GLOBAL
    // only: this paper id is per board·grade and shared by every workspace, so
    // a school's own question must never land in it.
    const candidates = await prisma.question.findMany({
      where: {
        board: s.board,
        grade: s.grade,
        type: 'MCQ',
        correctOptionIdx: { not: null },
        visibility: 'GLOBAL',
        ...questionsUnderWhere(topics.flatMap((t) => t.subtopics)),
      },
      orderBy: [{ difficulty: 'asc' }, { frequencyCount: 'desc' }, { id: 'asc' }],
      select: { id: true, maxMarks: true, allocatedSeconds: true, conceptKey: true },
    });
    // Candidates are already in pick order, so the first one met per topic is
    // that topic's easiest — the same choice the old per-topic query made.
    const topicOf = new Map(
      topics.flatMap((t) => t.subtopics.map((st) => [st.conceptKey, t.id] as const)),
    );
    const firstByTopic = new Map<string, (typeof candidates)[number]>();
    for (const q of candidates) {
      const topicId = topicOf.get(q.conceptKey);
      if (topicId && !firstByTopic.has(topicId)) firstByTopic.set(topicId, q);
    }
    const picks = topics
      .flatMap((t) => firstByTopic.get(t.id) ?? [])
      .slice(0, MAX_QUESTIONS)
      .map(({ id, maxMarks, allocatedSeconds }) => ({ id, maxMarks, allocatedSeconds }));
    if (picks.length < 3) return fail(res, 400, 'Not enough questions to build a diagnostic.');

    const id = paperIdFor(s.board, s.grade);
    const data = {
      title: `Diagnostic · ${s.board} Grade ${gradeLabel(s.grade)} Mathematics`,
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
    // Answered on the exam ladder, so it runs the same journey as an exam.
    const session = await prisma.studentPaper.create({
      data: {
        tenantId: req.tenant!.id,
        studentId: req.user!.id,
        paperId: paper.id,
        journey: NEW_SITTING_JOURNEY,
      },
    });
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
