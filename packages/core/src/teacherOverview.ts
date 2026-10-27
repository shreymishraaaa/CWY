/**
 * Teacher class overview for one paper: class averages, per-question bin
 * distributions, and the recommended next actions.
 *
 * Extracted from the old `src/routes/teacher.ts`. Also carries the publish-time
 * helper `questionTypeFor` that decides how an AI-solved paper item becomes a
 * real Question, since it is a domain rule rather than a routing concern. A
 * question's default time is `defaultAllocatedSeconds` in `@cwy/config`, which
 * the editor reads too.
 */

import type { QuestionType } from '@cwy/db';
import { prisma } from '@cwy/db';
import type { BinColor, RecommendedAction, TeacherOverview } from '@cwy/config';

/** Struggling share above which a question is flagged for re-teaching. */
export const RETEACH_RATIO = 0.5;

/** Boards name their marking guidance differently; teachers expect their own term. */
export const BOARD_SCHEME_TERM = {
  ICSE: "examiner's model answer",
  CBSE: 'value points / marking scheme',
} as const;

const emptyBinCounts = (): Record<BinColor, number> => ({
  GREEN: 0,
  PURPLE: 0,
  BLUE: 0,
  ORANGE: 0,
  PINK: 0,
});

const round1 = (n: number): number => Math.round(n * 10) / 10;
const sum = (counts: Record<BinColor, number>): number =>
  Object.values(counts).reduce((a, b) => a + b, 0);
const pct = (part: number, total: number): number => (total ? Math.round((part / total) * 100) : 0);

export async function computeOverview(paperId: string, tenantId: string): Promise<TeacherOverview> {
  const paper = await prisma.paper.findUnique({ where: { id: paperId } });
  if (!paper) throw new Error('Paper not found');

  // A GLOBAL paper is sat in every workspace; the overview is one school's.
  const studentPapers = await prisma.studentPaper.findMany({
    where: { paperId, tenantId },
    select: { id: true, studentId: true },
  });
  const totalStudents = new Set(studentPapers.map((s) => s.studentId)).size;

  const results = await prisma.questionResult.findMany({
    where: { studentPaperId: { in: studentPapers.map((s) => s.id) } },
    select: {
      questionId: true,
      finalBin: true,
      earnedMarks: true,
      studentPaper: { select: { studentId: true } },
      question: {
        select: {
          maxMarks: true,
          commonErrors: true,
          subtopic: { select: { id: true, name: true } },
        },
      },
    },
  });

  // Per-student totals, for class averages.
  const perStudent = new Map<string, { earned: number; possible: number }>();
  const topBinCounts = emptyBinCounts();

  interface QAgg {
    subtopicId: string;
    subtopicName: string;
    binCounts: Record<BinColor, number>;
    commonErrors: unknown[];
  }
  const byQuestion = new Map<string, QAgg>();

  for (const result of results) {
    const acc = perStudent.get(result.studentPaper.studentId) ?? { earned: 0, possible: 0 };
    acc.earned += result.earnedMarks;
    acc.possible += result.question.maxMarks;
    perStudent.set(result.studentPaper.studentId, acc);
    topBinCounts[result.finalBin] += 1;

    const agg =
      byQuestion.get(result.questionId) ??
      ({
        subtopicId: result.question.subtopic.id,
        subtopicName: result.question.subtopic.name,
        binCounts: emptyBinCounts(),
        commonErrors: (result.question.commonErrors as unknown[]) ?? [],
      } satisfies QAgg);
    agg.binCounts[result.finalBin] += 1;
    byQuestion.set(result.questionId, agg);
  }

  const students = [...perStudent.values()];
  const avgScore = students.length
    ? round1(students.reduce((a, s) => a + s.earned, 0) / students.length)
    : 0;
  const avgPercentage = students.length
    ? Math.round(
        (students.reduce((a, s) => a + (s.possible ? s.earned / s.possible : 0), 0) /
          students.length) *
          100,
      )
    : 0;

  const questionStats = [...byQuestion.entries()].map(([questionId, agg]) => {
    const total = sum(agg.binCounts);
    const struggling = agg.binCounts.PINK + agg.binCounts.ORANGE;
    const overThreshold = total > 0 && struggling / total > RETEACH_RATIO;
    // Per-error frequency is approximated by the count of struggling students —
    // the model does not attribute a specific error to a specific student.
    const commonErrors = (agg.commonErrors ?? [])
      .map((entry) => {
        const description =
          typeof entry === 'object' && entry && 'description' in entry
            ? String((entry as { description: unknown }).description)
            : String(entry);
        return { description, frequency: struggling };
      })
      .slice(0, 3);
    return {
      questionId,
      subtopicId: agg.subtopicId,
      subtopicName: agg.subtopicName,
      binCounts: agg.binCounts,
      overThreshold,
      commonErrors,
    };
  });

  const recommendedActions = questionStats.flatMap((q): RecommendedAction[] => {
    const struggling = q.binCounts.PINK + q.binCounts.ORANGE;
    const helpers = q.binCounts.GREEN + q.binCounts.PURPLE;
    if (q.overThreshold) {
      return [
        {
          type: 'RETEACH',
          questionId: q.questionId,
          reason: `${pct(struggling, sum(q.binCounts))}% of students are struggling`,
        },
      ];
    }
    if (struggling > 0 && helpers > 0) {
      return [
        {
          type: 'PEER_PAIR',
          questionId: q.questionId,
          reason: `${struggling} can be paired with ${helpers} helpers`,
        },
      ];
    }
    if (q.binCounts.BLUE > helpers && q.binCounts.BLUE > 0) {
      return [
        {
          type: 'MINI_TEST',
          questionId: q.questionId,
          reason: 'Many students nearly there — a mini test will consolidate',
        },
      ];
    }
    return [];
  });

  return {
    header: {
      paperId,
      paperTitle: paper.title,
      board: paper.board,
      grade: paper.grade,
      // A board added after these two has no term of its own yet.
      markingSchemeTerm:
        BOARD_SCHEME_TERM[paper.board as keyof typeof BOARD_SCHEME_TERM] ?? 'marking scheme',
    },
    totalStudents,
    classStats: { avgScore, avgPercentage, topBinCounts },
    questionStats,
    recommendedActions,
    computedAt: new Date().toISOString(),
  };
}

// ─────────────────────── Publish-time question shaping ───────────────────────

/**
 * Infer a question type from an AI-solved paper item.
 *
 * MCQ requires a well-formed options/index pair — the same rule the paper chain
 * applies — so an item that failed that validation becomes descriptive rather
 * than an MCQ with no answer key.
 */
export function questionTypeFor(item: {
  type?: 'MCQ' | 'SHORT_DESC' | 'MEDIUM_DESC' | 'LONG_DESC';
  options?: string[] | null;
  correctOptionIdx?: number | null;
  marks?: number | null;
}): QuestionType {
  const isMcq =
    Array.isArray(item.options) &&
    item.options.filter((option) => option.trim().length > 0).length >= 2 &&
    item.correctOptionIdx !== null &&
    item.correctOptionIdx !== undefined &&
    item.correctOptionIdx >= 0 &&
    item.correctOptionIdx < item.options.length;
  if (isMcq) return 'MCQ';

  if (item.type === 'SHORT_DESC' || item.type === 'MEDIUM_DESC' || item.type === 'LONG_DESC') {
    return item.type;
  }

  const marks = item.marks ?? 1;
  if (marks <= 2) return 'SHORT_DESC';
  if (marks <= 4) return 'MEDIUM_DESC';
  return 'LONG_DESC';
}
