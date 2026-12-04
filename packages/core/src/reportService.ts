import type { BinColor, Board, Grade, Paper, Question, QuestionResult, StudentPaper } from '@cwy/db';
import { prisma } from '@cwy/db';
import type { TopicWiseReport, TopicWiseTopic } from '@cwy/config/contracts';
import { syllabusTopicLabel } from './topicGrouping';

/**
 * ReportService — derives all student reports from QuestionResult / StudentPaper
 * (never recomputed on the client). Every report carries a header with the
 * board + grade so the curriculum is never ambiguous.
 */

// ── Shared shapes ──

export interface ReportHeader {
  studentPaperId: string;
  board: Board;
  grade: Grade;
  paperTitle: string;
}

export type BandGroupKey = 'greenPurple' | 'blue' | 'orangePink';

const BIN_RANK: Record<BinColor, number> = {
  GREEN: 0,
  PURPLE: 1,
  BLUE: 2,
  ORANGE: 3,
  PINK: 4,
};

function bandGroup(bin: BinColor): BandGroupKey {
  if (bin === 'GREEN' || bin === 'PURPLE') return 'greenPurple';
  if (bin === 'BLUE') return 'blue';
  return 'orangePink';
}

// ── Report DTOs ──

export interface MarksBreakdownReport {
  header: ReportHeader;
  totalEarned: number;
  totalPossible: number;
  percentage: number;
  bandSummary: Record<BandGroupKey, { earned: number; possible: number; count: number }>;
  lostMarksBreakdown: {
    byBand: Record<BandGroupKey, number>;
    topLostTopics: { topicId: string; name: string; lost: number }[];
  };
  improvementNote: string;
}

export interface QuestionWiseRow {
  questionId: string;
  topicName: string;
  subtopicName: string;
  qNumber: number;
  type: Question['type'];
  allocatedSeconds: number;
  secondsTaken: number;
  overTime: boolean;
  marksEarned: number;
  maxMarks: number;
  finalBin: BinColor;
}

export interface QuestionWiseReport {
  header: ReportHeader;
  rows: QuestionWiseRow[];
}

// The topic-wise shapes are the contract's own (`TopicWiseReport`), not a copy:
// a second definition here is the one that would miss the next field.

export interface TimeAnalysisReport {
  header: ReportHeader;
  answeringSeconds: number;
  hintSeconds: number;
  videoSeconds: number;
  theorySeconds: number;
  perQuestion: {
    questionId: string;
    qNumber: number;
    allocatedSeconds: number;
    secondsTaken: number;
    overTime: boolean;
  }[];
}

export interface PaperSummary {
  paperId: string;
  studentPaperId: string;
  date: string;
  percentage: number;
  binCounts: Record<BinColor, number>;
}

export interface ConfidenceBandTrend {
  topicId: string;
  topicName: string;
  points: { studentPaperId: string; date: string; band: 'GREEN' | 'BLUE' | 'ORANGE_PINK' }[];
}

export interface EffortMetrics {
  totalHours: number;
  avgSessionMin: number;
  daysPerWeek: number;
}

export interface ProgressDashboard {
  eligible: boolean;
  papers: PaperSummary[];
  confidenceBands: ConfidenceBandTrend[];
  effortMetrics: EffortMetrics;
}

// ── Internal per-paper context ──

interface PaperContext {
  sp: StudentPaper;
  paper: Paper;
  questions: Map<
    string,
    Question & {
      subtopic: {
        id: string;
        name: string;
        topic: {
          id: string;
          name: string;
          order: number;
          unit: { id: string; name: string; order: number };
        };
      };
    }
  >;
  results: QuestionResult[];
  secondsByQuestion: Map<string, number>;
  qNumberByQuestion: Map<string, number>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export class ReportService {
  private async loadPaperContext(studentPaperId: string): Promise<PaperContext> {
    const sp = await prisma.studentPaper.findUnique({ where: { id: studentPaperId } });
    if (!sp) throw new Error('StudentPaper not found');
    const paper = await prisma.paper.findUnique({ where: { id: sp.paperId } });
    if (!paper) throw new Error('Paper not found');

    const [questions, results, attempts] = await Promise.all([
      prisma.question.findMany({
        where: { id: { in: paper.questionIds } },
        include: {
          subtopic: {
            select: {
              id: true,
              name: true,
              topic: {
                select: {
                  id: true,
                  name: true,
                  order: true,
                  unit: { select: { id: true, name: true, order: true } },
                },
              },
            },
          },
        },
      }),
      prisma.questionResult.findMany({ where: { studentPaperId } }),
      prisma.attempt.findMany({ where: { studentPaperId }, select: { questionId: true, secondsTaken: true } }),
    ]);

    const qMap = new Map(questions.map((q) => [q.id, q]));
    const secondsByQuestion = new Map<string, number>();
    for (const a of attempts) {
      secondsByQuestion.set(a.questionId, (secondsByQuestion.get(a.questionId) ?? 0) + a.secondsTaken);
    }
    const qNumberByQuestion = new Map<string, number>();
    paper.questionIds.forEach((id, i) => qNumberByQuestion.set(id, i + 1));

    return { sp, paper, questions: qMap, results, secondsByQuestion, qNumberByQuestion };
  }

  private header(ctx: PaperContext): ReportHeader {
    return {
      studentPaperId: ctx.sp.id,
      board: ctx.paper.board,
      grade: ctx.paper.grade,
      paperTitle: ctx.paper.title,
    };
  }

  /** 1. Marks Breakdown. */
  async generateMarksBreakdown(studentPaperId: string): Promise<MarksBreakdownReport> {
    const ctx = await this.loadPaperContext(studentPaperId);

    const emptyGroup = () => ({ earned: 0, possible: 0, count: 0 });
    const bandSummary: Record<BandGroupKey, { earned: number; possible: number; count: number }> = {
      greenPurple: emptyGroup(),
      blue: emptyGroup(),
      orangePink: emptyGroup(),
    };
    const lostByTopic = new Map<string, { name: string; lost: number }>();

    let totalEarned = 0;
    let totalPossible = 0;

    for (const r of ctx.results) {
      const q = ctx.questions.get(r.questionId);
      if (!q) continue;
      const group = bandGroup(r.finalBin);
      bandSummary[group].earned += r.earnedMarks;
      bandSummary[group].possible += q.maxMarks;
      bandSummary[group].count += 1;
      totalEarned += r.earnedMarks;
      totalPossible += q.maxMarks;

      const topic = q.subtopic.topic;
      const lost = q.maxMarks - r.earnedMarks;
      const cur = lostByTopic.get(topic.id) ?? { name: topic.name, lost: 0 };
      cur.lost += lost;
      lostByTopic.set(topic.id, cur);
    }

    const byBand: Record<BandGroupKey, number> = {
      greenPurple: bandSummary.greenPurple.possible - bandSummary.greenPurple.earned,
      blue: bandSummary.blue.possible - bandSummary.blue.earned,
      orangePink: bandSummary.orangePink.possible - bandSummary.orangePink.earned,
    };
    const topLostTopics = [...lostByTopic.entries()]
      .map(([topicId, v]) => ({ topicId, name: v.name, lost: round1(v.lost) }))
      .filter((t) => t.lost > 0)
      .sort((a, b) => b.lost - a.lost)
      .slice(0, 3);

    // Converting Blue (½ marks) → Green recovers the other half.
    const blueGain = round1(byBand.blue);
    const improvementNote =
      bandSummary.blue.count > 0
        ? `Converting ${bandSummary.blue.count} Blue answer${bandSummary.blue.count === 1 ? '' : 's'} to Green would add ${blueGain} marks`
        : 'Great consistency — keep your Green answers fast and accurate!';

    return {
      header: this.header(ctx),
      totalEarned: round1(totalEarned),
      totalPossible: round1(totalPossible),
      percentage: totalPossible > 0 ? Math.round((totalEarned / totalPossible) * 100) : 0,
      bandSummary: roundGroups(bandSummary),
      lostMarksBreakdown: { byBand: roundRecord(byBand), topLostTopics },
      improvementNote,
    };
  }

  /** 2. Question-wise. Sorted by bin (GREEN→PINK) then marks desc. */
  async generateQuestionWise(studentPaperId: string): Promise<QuestionWiseReport> {
    const ctx = await this.loadPaperContext(studentPaperId);

    const rows: QuestionWiseRow[] = ctx.results.map((r) => {
      const q = ctx.questions.get(r.questionId)!;
      const secondsTaken = ctx.secondsByQuestion.get(r.questionId) ?? 0;
      return {
        questionId: r.questionId,
        topicName: q.subtopic.topic.name,
        subtopicName: q.subtopic.name,
        qNumber: ctx.qNumberByQuestion.get(r.questionId) ?? 0,
        type: q.type,
        allocatedSeconds: q.allocatedSeconds,
        secondsTaken,
        overTime: secondsTaken > q.allocatedSeconds,
        marksEarned: round1(r.earnedMarks),
        maxMarks: q.maxMarks,
        finalBin: r.finalBin,
      };
    });

    rows.sort((a, b) => BIN_RANK[a.finalBin] - BIN_RANK[b.finalBin] || b.marksEarned - a.marksEarned);
    return { header: this.header(ctx), rows };
  }

  /**
   * 3. Topic-wise. Accepts `board` to apply board-correct syllabus grouping
   * (defaults to the paper's board). Sorted best → worst by dominant bin.
   */
  async generateTopicWise(studentPaperId: string, board?: Board): Promise<TopicWiseReport> {
    const ctx = await this.loadPaperContext(studentPaperId);
    const useBoard = board ?? ctx.paper.board;
    const grade = ctx.paper.grade;

    interface Agg {
      topicId: string;
      rawName: string;
      topicOrder: number;
      unit: { id: string; name: string; order: number };
      counts: Record<BinColor, number>;
      totalEarned: number;
      totalPossible: number;
      questions: TopicWiseTopic['questions'];
    }
    const byTopic = new Map<string, Agg>();

    for (const r of ctx.results) {
      const q = ctx.questions.get(r.questionId);
      if (!q) continue;
      const topic = q.subtopic.topic;
      const agg =
        byTopic.get(topic.id) ??
        ({
          topicId: topic.id,
          rawName: topic.name,
          topicOrder: topic.order,
          unit: topic.unit,
          counts: { GREEN: 0, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 0 },
          totalEarned: 0,
          totalPossible: 0,
          questions: [],
        } as Agg);
      agg.counts[r.finalBin] += 1;
      agg.totalEarned += r.earnedMarks;
      agg.totalPossible += q.maxMarks;
      agg.questions.push({
        questionId: r.questionId,
        subtopicName: q.subtopic.name,
        finalBin: r.finalBin,
        marksEarned: round1(r.earnedMarks),
        maxMarks: q.maxMarks,
      });
      byTopic.set(topic.id, agg);
    }

    // Best → worst by dominant bin, then in syllabus order: unit, then topic.
    // The order is the curriculum's own, so it holds for every board and grade.
    const ranked = [...byTopic.values()].sort(
      (a, b) =>
        BIN_RANK[dominantBin(a.counts)] - BIN_RANK[dominantBin(b.counts)] ||
        a.unit.order - b.unit.order ||
        a.topicOrder - b.topicOrder,
    );
    const topics: TopicWiseTopic[] = ranked.map((agg) => ({
      topicId: agg.topicId,
      // Board-correct label/terminology.
      topicName: syllabusTopicLabel(useBoard, grade, agg.rawName),
      unitId: agg.unit.id,
      unitName: agg.unit.name,
      unitOrder: agg.unit.order,
      dominantBin: dominantBin(agg.counts),
      totalEarned: round1(agg.totalEarned),
      totalPossible: round1(agg.totalPossible),
      questions: agg.questions,
    }));

    const strongest = topics[0] ?? null;
    const watchTopics = topics
      .filter((t) => t.dominantBin === 'BLUE')
      .map((t) => ({ topicId: t.topicId, topicName: t.topicName }));
    // Weakest first = remedial order (worst dominant bin first).
    const weakestTopics = topics
      .filter((t) => t.dominantBin === 'ORANGE' || t.dominantBin === 'PINK')
      .sort((a, b) => BIN_RANK[b.dominantBin] - BIN_RANK[a.dominantBin])
      .map((t) => ({ topicId: t.topicId, topicName: t.topicName }));

    return {
      header: this.header(ctx),
      topics,
      strongestTopic: strongest ? { topicId: strongest.topicId, topicName: strongest.topicName } : null,
      watchTopics,
      weakestTopics,
    };
  }

  /** 4. Time Analysis. */
  async generateTimeAnalysis(studentPaperId: string): Promise<TimeAnalysisReport> {
    const ctx = await this.loadPaperContext(studentPaperId);

    const answeringSeconds = [...ctx.secondsByQuestion.values()].reduce((a, b) => a + b, 0);
    const perQuestion = ctx.results.map((r) => {
      const q = ctx.questions.get(r.questionId)!;
      const secondsTaken = ctx.secondsByQuestion.get(r.questionId) ?? 0;
      return {
        questionId: r.questionId,
        qNumber: ctx.qNumberByQuestion.get(r.questionId) ?? 0,
        allocatedSeconds: q.allocatedSeconds,
        secondsTaken,
        overTime: secondsTaken > q.allocatedSeconds,
      };
    });
    perQuestion.sort((a, b) => a.qNumber - b.qNumber);

    return {
      header: this.header(ctx),
      answeringSeconds,
      hintSeconds: ctx.sp.hintTimeSeconds,
      videoSeconds: ctx.sp.videoTimeSeconds,
      theorySeconds: ctx.sp.theoryTimeSeconds,
      perQuestion,
    };
  }

  /**
   * 5. Multi-paper Progress Dashboard. Only meaningful with ≥ 3 papers.
   *
   * Scoped to one board+grade. A student keeps their history across a scope
   * change, so without the filter a Grade 12 dashboard would plot last year's
   * Grade 10 papers on the same trend line — and the ≥ 3 eligibility check would
   * pass on papers the student cannot see.
   */
  async generateProgressDashboard(
    tenantId: string,
    studentId: string,
    board: Board,
    grade: Grade,
  ): Promise<ProgressDashboard> {
    const submitted = await prisma.studentPaper.findMany({
      where: { tenantId, studentId, status: 'submitted', paper: { board, grade } },
      orderBy: { submittedAt: 'asc' },
    });

    if (submitted.length < 3) {
      return {
        eligible: false,
        papers: [],
        confidenceBands: [],
        effortMetrics: await this.effort(tenantId, studentId, board, grade),
      };
    }

    const spIds = submitted.map((s) => s.id);
    const results = await prisma.questionResult.findMany({
      where: { studentPaperId: { in: spIds } },
      select: {
        studentPaperId: true,
        finalBin: true,
        earnedMarks: true,
        question: {
          select: { maxMarks: true, subtopic: { select: { topic: { select: { id: true, name: true } } } } },
        },
      },
    });

    const dateOf = new Map(submitted.map((s) => [s.id, (s.submittedAt ?? s.startedAt).toISOString()]));

    // Paper summaries.
    interface Acc {
      earned: number;
      possible: number;
      binCounts: Record<BinColor, number>;
    }
    const perPaper = new Map<string, Acc>();
    // Topic trend: topicId -> paperId -> counts.
    const topicTrend = new Map<string, { name: string; perPaper: Map<string, Record<BinColor, number>> }>();

    for (const r of results) {
      const acc =
        perPaper.get(r.studentPaperId) ??
        ({ earned: 0, possible: 0, binCounts: { GREEN: 0, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 0 } } as Acc);
      acc.earned += r.earnedMarks;
      acc.possible += r.question.maxMarks;
      acc.binCounts[r.finalBin] += 1;
      perPaper.set(r.studentPaperId, acc);

      const topic = r.question.subtopic.topic;
      const t = topicTrend.get(topic.id) ?? { name: topic.name, perPaper: new Map() };
      const counts = t.perPaper.get(r.studentPaperId) ?? { GREEN: 0, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 0 };
      counts[r.finalBin] += 1;
      t.perPaper.set(r.studentPaperId, counts);
      topicTrend.set(topic.id, t);
    }

    const papers: PaperSummary[] = submitted.map((s) => {
      const acc = perPaper.get(s.id);
      const possible = acc?.possible ?? 0;
      return {
        paperId: s.paperId,
        studentPaperId: s.id,
        date: dateOf.get(s.id)!,
        percentage: possible > 0 ? Math.round(((acc?.earned ?? 0) / possible) * 100) : 0,
        binCounts: acc?.binCounts ?? { GREEN: 0, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 0 },
      };
    });

    const confidenceBands: ConfidenceBandTrend[] = [...topicTrend.entries()].map(([topicId, t]) => ({
      topicId,
      topicName: t.name,
      points: submitted
        .filter((s) => t.perPaper.has(s.id))
        .map((s) => ({
          studentPaperId: s.id,
          date: dateOf.get(s.id)!,
          band: binToBand(dominantBin(t.perPaper.get(s.id)!)),
        })),
    }));

    return {
      eligible: true,
      papers,
      confidenceBands,
      effortMetrics: await this.effort(tenantId, studentId, board, grade),
    };
  }

  private async effort(
    tenantId: string,
    studentId: string,
    board: Board,
    grade: Grade,
  ): Promise<EffortMetrics> {
    const sessions = await prisma.studentPaper.findMany({
      where: { tenantId, studentId, paper: { board, grade } },
      select: { totalTimeOnTask: true, startedAt: true },
    });
    const totalSeconds = sessions.reduce((a, s) => a + s.totalTimeOnTask, 0);
    const totalHours = Math.round((totalSeconds / 3600) * 10) / 10;
    const avgSessionMin = sessions.length ? Math.round(totalSeconds / sessions.length / 60) : 0;

    const days = new Set(sessions.map((s) => s.startedAt.toISOString().slice(0, 10)));
    let weeks = 1;
    if (sessions.length > 1) {
      const times = sessions.map((s) => s.startedAt.getTime());
      weeks = Math.max(1, (Math.max(...times) - Math.min(...times)) / DAY_MS / 7);
    }
    return { totalHours, avgSessionMin, daysPerWeek: Math.round((days.size / weeks) * 10) / 10 };
  }
}

export const reportService = new ReportService();

// ── helpers ──

function dominantBin(counts: Record<BinColor, number>): BinColor {
  let best: BinColor = 'GREEN';
  let max = -1;
  (Object.keys(BIN_RANK) as BinColor[]).forEach((bin) => {
    if (counts[bin] > max) {
      max = counts[bin];
      best = bin;
    }
  });
  return best;
}

function binToBand(bin: BinColor): 'GREEN' | 'BLUE' | 'ORANGE_PINK' {
  if (bin === 'GREEN' || bin === 'PURPLE') return 'GREEN';
  if (bin === 'BLUE') return 'BLUE';
  return 'ORANGE_PINK';
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function roundRecord(r: Record<BandGroupKey, number>): Record<BandGroupKey, number> {
  return { greenPurple: round1(r.greenPurple), blue: round1(r.blue), orangePink: round1(r.orangePink) };
}

function roundGroups(
  g: Record<BandGroupKey, { earned: number; possible: number; count: number }>,
): Record<BandGroupKey, { earned: number; possible: number; count: number }> {
  const fix = (x: { earned: number; possible: number; count: number }) => ({
    earned: round1(x.earned),
    possible: round1(x.possible),
    count: x.count,
  });
  return { greenPurple: fix(g.greenPurple), blue: fix(g.blue), orangePink: fix(g.orangePink) };
}
