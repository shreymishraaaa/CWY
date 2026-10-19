import { Router } from 'express';
import { prisma } from '@cwy/db';
import type { BinColor } from '@cwy/config';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { beatYourBestPaperWhere } from '../lib/access';
import { ok } from '../lib/envelope';

export const challengeRouter: Router = Router();
challengeRouter.use(requireAuth, requireTenantContext);

type Bins = Record<BinColor, number>;
const emptyBins = (): Bins => ({ GREEN: 0, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 0 });
const masteredOf = (b: Bins): number => b.GREEN + b.PURPLE;

interface RunSummary {
  studentPaperId: string;
  status: string;
  startedAt: Date;
  submittedAt: Date | null;
  totalSeconds: number;
  bins: Bins;
  mastered: number;
  answered: number;
  earnedMarks: number;
}

/**
 * All of a student's runs of one paper in this workspace, oldest → newest, each
 * summarised. The tenant is in the lookup: the same person sitting the same
 * past paper at school and at home has two records, not one.
 */
async function runsForPaper(
  tenantId: string,
  studentId: string,
  paperId: string,
): Promise<RunSummary[]> {
  const sessions = await prisma.studentPaper.findMany({
    where: { tenantId, studentId, paperId },
    orderBy: { startedAt: 'asc' },
    select: { id: true, status: true, startedAt: true, submittedAt: true, totalTimeOnTask: true },
  });
  if (sessions.length === 0) return [];

  const results = await prisma.questionResult.findMany({
    where: { studentPaperId: { in: sessions.map((s) => s.id) } },
    select: { studentPaperId: true, finalBin: true, earnedMarks: true },
  });
  const agg = new Map<string, { bins: Bins; earnedMarks: number; answered: number }>();
  for (const r of results) {
    const a = agg.get(r.studentPaperId) ?? { bins: emptyBins(), earnedMarks: 0, answered: 0 };
    a.bins[r.finalBin] += 1;
    a.earnedMarks += r.earnedMarks;
    a.answered += 1;
    agg.set(r.studentPaperId, a);
  }

  return sessions.map((s) => {
    const a = agg.get(s.id) ?? { bins: emptyBins(), earnedMarks: 0, answered: 0 };
    return {
      studentPaperId: s.id,
      status: s.status,
      startedAt: s.startedAt,
      submittedAt: s.submittedAt,
      totalSeconds: s.totalTimeOnTask,
      bins: a.bins,
      mastered: masteredOf(a.bins),
      answered: a.answered,
      earnedMarks: a.earnedMarks,
    };
  });
}

function bestOf(runs: RunSummary[]): { mastered: number; earnedMarks: number; fastestSeconds: number } | null {
  const submitted = runs.filter((r) => r.status === 'submitted');
  if (submitted.length === 0) return null;
  const times = submitted.map((r) => r.totalSeconds).filter((t) => t > 0);
  return {
    mastered: Math.max(...submitted.map((r) => r.mastered)),
    earnedMarks: Math.max(...submitted.map((r) => r.earnedMarks)),
    fastestSeconds: times.length ? Math.min(...times) : 0,
  };
}

/**
 * GET /api/v1/challenge/papers — "Beat your best": the past papers this student
 * has already sat here, with a best-run rollup.
 *
 * Only CWY's own full papers (`beatYourBestPaperWhere`). A teacher's paper is
 * never offered — it is sat once, and the start route refuses a second sitting
 * whatever page sent the student there.
 */
challengeRouter.get(
  '/papers',
  asyncHandler(async (req, res) => {
    const studentId = req.user!.id;
    const tenantId = req.tenant!.id;
    const mySessions = await prisma.studentPaper.findMany({
      where: { tenantId, studentId, paper: beatYourBestPaperWhere },
      select: { paperId: true },
    });
    const paperIds = [...new Set(mySessions.map((s) => s.paperId))];
    if (paperIds.length === 0) return ok(res, []);

    const papers = await prisma.paper.findMany({
      where: { id: { in: paperIds } },
      select: { id: true, title: true, mode: true, examYear: true, totalMarks: true, questionIds: true },
    });

    const out = [];
    for (const p of papers) {
      const runs = await runsForPaper(tenantId, studentId, p.id);
      const best = bestOf(runs);
      out.push({
        paperId: p.id,
        title: p.title,
        mode: p.mode,
        examYear: p.examYear,
        totalMarks: p.totalMarks,
        questionCount: p.questionIds.length,
        attempts: runs.length,
        submittedAttempts: runs.filter((r) => r.status === 'submitted').length,
        best,
      });
    }
    // Most-contested papers first (where self-competition is most meaningful).
    out.sort((a, b) => b.submittedAttempts - a.submittedAttempts || b.attempts - a.attempts);
    return ok(res, out);
  }),
);
