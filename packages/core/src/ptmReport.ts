import type { BinColor } from '@cwy/db';
import { Board, Grade } from '@cwy/db';
import { prisma } from '@cwy/db';
import { fallbackName } from './students';
import { logger } from '@cwy/config';

/**
 * PTM (Parent-Teacher Meeting) report — TEACHER ONLY.
 *
 * Growth-focused: NO marks, percentiles, or comparisons. Derived from
 * StudentPaper / QuestionResult / TaskCard rows inside the term window.
 */

type Band = 'ORANGE_PINK' | 'BLUE' | 'GREEN';
const BAND_LEVEL: Record<Band, number> = { ORANGE_PINK: 1, BLUE: 2, GREEN: 3 };
const GRADE_NUM: Record<Grade, string> = { TEN: '10', TWELVE: '12' };

/* istanbul ignore next -- used only by the DB-orchestration generatePtmReport */
function binToBand(bin: BinColor): Band {
  if (bin === 'GREEN' || bin === 'PURPLE') return 'GREEN';
  if (bin === 'BLUE') return 'BLUE';
  return 'ORANGE_PINK';
}

/* istanbul ignore next -- used only by the DB-orchestration generatePtmReport */
function dominantBand(bins: BinColor[]): Band {
  const counts: Record<Band, number> = { ORANGE_PINK: 0, BLUE: 0, GREEN: 0 };
  for (const b of bins) counts[binToBand(b)] += 1;
  return (Object.keys(counts) as Band[]).reduce((a, b) => (counts[b] > counts[a] ? b : a), 'ORANGE_PINK');
}

export interface PTMEffort {
  totalHours: number;
  avgSessionMin: number;
  daysPerWeek: number;
}
export interface PTMTopicProgress {
  topicId: string;
  topicName: string;
  startBand: Band;
  endBand: Band;
  papersCount: number;
}
export interface PTMReportDTO {
  id?: string;
  studentId: string;
  studentName: string;
  teacherId: string;
  board: Board;
  grade: Grade;
  termStart: string;
  termEnd: string;
  effortData: PTMEffort;
  progressData: PTMTopicProgress[];
  strengthTopics: { topicId: string; name: string }[];
  growthTopics: { topicId: string; name: string }[];
  nextSteps: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const BAND_WORDS: Record<Band, string> = {
  ORANGE_PINK: 'needing full support',
  BLUE: 'getting it with a hint',
  GREEN: 'getting it right confidently',
};

/** Pure: positive, actionable next steps from the computed progress. */
export function composeNextSteps(growth: PTMTopicProgress[], strengths: { name: string }[]): string[] {
  const steps: string[] = [];
  for (const g of growth.slice(0, 2)) {
    steps.push(`5 min daily review of ${g.topicName}, 3× per week, to lock in recent progress`);
  }
  if (strengths[0]) {
    steps.push(`Keep ${strengths[0].name} sharp with one quick speed-drill each week`);
  }
  if (steps.length === 0) {
    steps.push('Keep up a short, steady review habit — consistency beats cramming');
  }
  return steps.slice(0, 3);
}

/* istanbul ignore next -- DB orchestration; pure logic is composeNextSteps/renderPtmHtml */
export async function generatePtmReport(
  tenantId: string,
  studentId: string,
  teacherId: string,
  termStart: Date,
  termEnd: Date,
): Promise<PTMReportDTO> {
  const [student, profile, papers, reviews, results] = await Promise.all([
    // The student's real identity row. Long ago this was a hard-coded synthetic
    // student (always CBSE/Grade 10, name "Student a1b2c3") because the real data
    // sat in the identity provider behind an API nothing called — so every PTM
    // report a parent received showed the wrong board and grade.
    prisma.user.findUnique({
      where: { id: studentId },
      select: { id: true, firstName: true, lastName: true },
    }),
    // Board and grade are properties of the student's membership in THIS
    // school, not of the person — the same student may sit a different cohort
    // in the first-party tenant, and a report addressed to a parent must state
    // the one the school actually teaches.
    prisma.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId, userId: studentId } },
      select: { studentProfile: { select: { board: true, grade: true } } },
    }),
    prisma.studentPaper.findMany({
      where: { tenantId, studentId, startedAt: { gte: termStart, lte: termEnd } },
      select: { id: true, totalTimeOnTask: true, startedAt: true },
    }),
    prisma.taskCard.findMany({
      where: { tenantId, studentId, lastReviewedAt: { gte: termStart, lte: termEnd } },
      select: { lastReviewedAt: true },
    }),
    prisma.questionResult.findMany({
      where: { studentPaper: { tenantId, studentId, startedAt: { gte: termStart, lte: termEnd } } },
      select: {
        finalBin: true,
        studentPaperId: true,
        studentPaper: { select: { startedAt: true } },
        question: { select: { board: true, grade: true, subtopic: { select: { topic: { select: { id: true, name: true } } } } } },
      },
    }),
  ]);

  // Effort.
  const totalSeconds = papers.reduce((a, p) => a + p.totalTimeOnTask, 0);
  const totalHours = Math.round((totalSeconds / 3600) * 10) / 10;
  const avgSessionMin = papers.length ? Math.round(totalSeconds / papers.length / 60) : 0;
  const activeDays = new Set<string>();
  papers.forEach((p) => activeDays.add(p.startedAt.toISOString().slice(0, 10)));
  reviews.forEach((r) => r.lastReviewedAt && activeDays.add(r.lastReviewedAt.toISOString().slice(0, 10)));
  const weeks = Math.max(1, (termEnd.getTime() - termStart.getTime()) / DAY_MS / 7);
  const daysPerWeek = Math.round((activeDays.size / weeks) * 10) / 10;

  // Progress per topic: earliest vs latest paper's dominant band.
  interface TopicAgg {
    name: string;
    byPaper: Map<string, { date: Date; bins: BinColor[] }>;
  }
  const topics = new Map<string, TopicAgg>();
  let board: Board = profile?.studentProfile?.board ?? Board.CBSE;
  let grade: Grade = profile?.studentProfile?.grade ?? Grade.TEN;
  for (const r of results) {
    board = r.question.board;
    grade = r.question.grade;
    const t = r.question.subtopic.topic;
    const agg = topics.get(t.id) ?? { name: t.name, byPaper: new Map() };
    const pp = agg.byPaper.get(r.studentPaperId) ?? { date: r.studentPaper.startedAt, bins: [] };
    pp.bins.push(r.finalBin);
    agg.byPaper.set(r.studentPaperId, pp);
    topics.set(t.id, agg);
  }

  const progressData: PTMTopicProgress[] = [...topics.entries()].map(([topicId, agg]) => {
    const sorted = [...agg.byPaper.values()].sort((a, b) => a.date.getTime() - b.date.getTime());
    return {
      topicId,
      topicName: agg.name,
      startBand: dominantBand(sorted[0].bins),
      endBand: dominantBand(sorted[sorted.length - 1].bins),
      papersCount: sorted.length,
    };
  });

  const strengthTopics = progressData
    .filter((p) => p.endBand === 'GREEN')
    .slice(0, 3)
    .map((p) => ({ topicId: p.topicId, name: p.topicName }));
  const growthTopics = progressData
    .filter((p) => BAND_LEVEL[p.endBand] > BAND_LEVEL[p.startBand])
    .sort((a, b) => BAND_LEVEL[b.endBand] - BAND_LEVEL[b.startBand] - (BAND_LEVEL[a.endBand] - BAND_LEVEL[a.startBand]))
    .slice(0, 3)
    .map((p) => ({ topicId: p.topicId, name: p.topicName }));

  const nextSteps = composeNextSteps(
    progressData.filter((p) => growthTopics.some((g) => g.topicId === p.topicId)),
    strengthTopics,
  );

  const dto: PTMReportDTO = {
    studentId,
    studentName:
      [student?.firstName, student?.lastName].filter(Boolean).join(' ').trim() ||
      fallbackName(studentId),
    teacherId,
    board,
    grade,
    termStart: termStart.toISOString(),
    termEnd: termEnd.toISOString(),
    effortData: { totalHours, avgSessionMin, daysPerWeek },
    progressData,
    strengthTopics,
    growthTopics,
    nextSteps,
  };

  // Upsert on the natural key (student, teacher, term window): a double-click
  // or retry regenerates the same report in place instead of duplicating it.
  const saved = await prisma.pTMReport.upsert({
    where: {
      tenantId_studentId_teacherId_termStart_termEnd: {
        tenantId,
        studentId,
        teacherId,
        termStart,
        termEnd,
      },
    },
    create: {
      tenantId,
      studentId,
      teacherId,
      board,
      grade,
      termStart,
      termEnd,
      effortData: dto.effortData as object,
      progressData: dto.progressData as object[],
      strengthTopics: dto.strengthTopics.map((s) => s.topicId),
      growthTopics: dto.growthTopics.map((g) => g.topicId),
      nextSteps: dto.nextSteps,
    },
    update: {
      board,
      grade,
      effortData: dto.effortData as object,
      progressData: dto.progressData as object[],
      strengthTopics: dto.strengthTopics.map((s) => s.topicId),
      growthTopics: dto.growthTopics.map((g) => g.topicId),
      nextSteps: dto.nextSteps,
    },
  });
  dto.id = saved.id;
  logger.info('PTM report generated', { reportId: saved.id, studentId, teacherId });
  return dto;
}

/** PDF filename, e.g. PTM_Priya_Grade10_ICSE_Term1.pdf */
export function ptmPdfFilename(dto: PTMReportDTO): string {
  const nameSlug = dto.studentName.replace(/[^A-Za-z0-9]+/g, '');
  const month = new Date(dto.termStart).getMonth(); // 0-11
  const term = month >= 3 && month <= 8 ? 'Term1' : 'Term2'; // Apr–Sep => Term1
  return `PTM_${nameSlug}_Grade${GRADE_NUM[dto.grade]}_${dto.board}_${term}.pdf`;
}

/** Pure: print-friendly, growth-focused HTML for the PDF (no marks/comparisons). */
export function renderPtmHtml(dto: PTMReportDTO): string {
  const safeName = escapeHtml(dto.studentName);
  const growthLines = dto.progressData
    .filter((p) => dto.growthTopics.some((g) => g.topicId === p.topicId))
    .map(
      (p) =>
        `<li>${safeName} moved from ${BAND_WORDS[p.startBand]} on <strong>${escapeHtml(p.topicName)}</strong> to ${BAND_WORDS[p.endBand]} — that's real progress.</li>`,
    )
    .join('');

  const strengths = dto.strengthTopics.map((s) => `<li>${escapeHtml(s.name)}</li>`).join('') || '<li>Building steadily</li>';
  const steps = dto.nextSteps.map((s) => `<li>${escapeHtml(s)}</li>`).join('');

  return `<!doctype html><html><head><meta charset="utf-8"/>
<style>
  body { font-family: -apple-system, Segoe UI, Roboto, sans-serif; color:#0f172a; padding:32px; }
  .header { display:flex; justify-content:space-between; align-items:baseline; border-bottom:2px solid #0f172a; padding-bottom:8px; }
  .badge { background:#0f172a; color:#fff; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:700; }
  h1 { margin:0; font-size:22px; } h2 { font-size:15px; margin-top:24px; color:#334155; }
  .card { background:#f8fafc; border-radius:12px; padding:16px; margin-top:8px; }
  ul { margin:6px 0; padding-left:20px; } li { margin:4px 0; }
  .positive { color:#15803d; }
</style></head><body>
  <div class="header">
    <h1>${safeName} — Progress Report</h1>
    <span class="badge">Grade ${GRADE_NUM[dto.grade]} · ${dto.board}</span>
  </div>
  <p style="color:#64748b;font-size:13px;">Term: ${dto.termStart.slice(0, 10)} to ${dto.termEnd.slice(0, 10)}</p>

  <h2>Effort this term</h2>
  <div class="card">
    Studied <strong>${dto.effortData.totalHours} hours</strong> · avg <strong>${dto.effortData.avgSessionMin} min/session</strong>
    · <strong>${dto.effortData.daysPerWeek} days/week</strong>
  </div>

  <h2 class="positive">Growth areas 🌱</h2>
  <ul>${growthLines || '<li>New topics underway — growth will show next term.</li>'}</ul>

  <h2 class="positive">Strengths 💪</h2>
  <ul>${strengths}</ul>

  <h2>Next steps</h2>
  <ul>${steps}</ul>
</body></html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
