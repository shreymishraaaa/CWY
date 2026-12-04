/**
 * The mastery sheet — a student's ONE report on one paper.
 *
 * It replaces the five-tab report with the single grid the schools hand out:
 * five bands down the left rail, one row per question, the support the student
 * leaned on in columns, and the marks still waiting at the foot. Everything a
 * tab used to own — marks, question view, topics, time — is a column here.
 *
 * Pure, over rows the loader has already fetched. Every support count is read
 * from what the student actually did, not estimated from the band:
 *
 *   - hints   — the ladder rungs unlocked: every attempt past the first opens
 *               one (the attempt route's own rule), so it is attempts − 1, at
 *               most two;
 *   - theory  — the re-teach content opens on the third attempt;
 *   - cards   — whether finalising left a card in the review queue;
 *   - videos  — what is on hand for the sub-topic: the question's own video
 *               and the school's teacher picks. Video viewing is not tracked
 *               per question, so this is availability, and the column says so
 *               by never exceeding what exists;
 *   - papers  — how often the bank has seen it in board papers.
 *
 * A question the student never reached has no band. It is listed after the
 * five bands, not dropped and not filed under Pink — Pink means three attempts
 * and no solve, and the class report already calls it QNA. Its marks join the
 * Average's denominator once the paper is submitted, by `countsTowardMarks` —
 * the same rule every teacher figure uses, so the two never disagree.
 */
import type {
  BinColor,
  Board,
  Grade,
  MasterySheetOption,
  MasterySheetReport,
  MasterySheetRow,
  PaperMode,
  QuestionType,
} from '@cwy/config/contracts';
import { QUESTION_DESCRIPTOR, REPORT_BIN_ORDER, emptyBinCounts } from '@cwy/config/contracts';
import { countsTowardMarks } from './actionPlans';

export interface SheetQuestion {
  id: string;
  qNumber: number;
  prompt: string;
  type: QuestionType;
  maxMarks: number;
  allocatedSeconds: number;
  subtopicId: string;
  subtopicName: string;
  topicName: string;
  unitId: string;
  unitName: string;
  frequencyCount: number;
  commonError: string | null;
  /** The question's own video plus the school's picks for its sub-topic. */
  videosOnHand: number;
}

export interface SheetResult {
  bin: BinColor;
  earnedMarks: number;
  attemptsUsed: number;
  overTime: boolean;
  secondsTaken: number;
  /** A card for this question is still in the review queue. */
  inReview: boolean;
}

export interface SheetInput {
  studentPaperId: string;
  studentId: string;
  studentName: string;
  gradeSection: string;
  subject: string;
  paperTitle: string;
  board: Board;
  grade: Grade;
  mode: PaperMode;
  submittedAt: string | null;
  questions: SheetQuestion[];
  /** Keyed by question id; absent means the question was not reached. */
  results: Map<string, SheetResult>;
  pendingReviews?: Map<string, string>;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

const MASTERED: BinColor[] = ['GREEN', 'PURPLE'];

export function buildMasterySheet(input: SheetInput): MasterySheetReport {
  const rows: MasterySheetRow[] = input.questions.map((q) => {
    const result = input.results.get(q.id) ?? null;
    const missed = result ? q.maxMarks - result.earnedMarks : q.maxMarks;
    return {
      questionId: q.id,
      reviewReason: result ? null : (input.pendingReviews?.get(q.id) ?? null),
      qNumber: q.qNumber,
      questionText: q.prompt,
      type: q.type,
      maxMarks: q.maxMarks,
      marksObtained: result?.earnedMarks ?? 0,
      secondsTaken: result?.secondsTaken ?? 0,
      allocatedSeconds: q.allocatedSeconds,
      overTime: result?.overTime ?? false,
      topicName: q.topicName,
      unitId: q.unitId,
      unitName: q.unitName,
      subtopicId: q.subtopicId,
      subtopicName: q.subtopicName,
      descriptor: QUESTION_DESCRIPTOR[q.type],
      practisePapers: q.frequencyCount,
      videos: q.videosOnHand,
      hints: result ? Math.min(2, Math.max(0, result.attemptsUsed - 1)) : 0,
      theory: result && result.attemptsUsed >= 3 ? 1 : 0,
      taskCards: result?.inReview ? 1 : 0,
      bin: result?.bin ?? null,
      // Full marks leave no error to analyse; an uploaded question may carry
      // no mistakes yet, and the sheet must not fall over on it.
      commonError: result && missed > 0 ? q.commonError : null,
    };
  });

  const binCounts = emptyBinCounts();
  for (const row of rows) if (row.bin) binCounts[row.bin] += 1;

  const submitted = input.submittedAt !== null;
  const totalEarned = round1(rows.reduce((s, r) => s + r.marksObtained, 0));
  const totalPossible = rows.reduce(
    (s, r) =>
      s + (countsTowardMarks(r.bin !== null, submitted, Boolean(r.reviewReason)) ? r.maxMarks : 0),
    0,
  );
  // What is recoverable sits only in Blue, Orange and Pink — summed directly so
  // the footer shows its own working rather than a subtraction of totals.
  const marksWaiting = round1(
    rows
      .filter((r) => r.bin && !MASTERED.includes(r.bin))
      .reduce((s, r) => s + (r.maxMarks - r.marksObtained), 0),
  );
  const notAttempted = rows.filter((r) => !r.bin && !r.reviewReason).length;
  const order = (bin: BinColor | null) =>
    bin ? REPORT_BIN_ORDER.indexOf(bin) : REPORT_BIN_ORDER.length;

  return {
    header: {
      studentPaperId: input.studentPaperId,
      studentId: input.studentId,
      studentName: input.studentName,
      gradeSection: input.gradeSection,
      subject: input.subject,
      paperTitle: input.paperTitle,
      board: input.board,
      grade: input.grade,
      mode: input.mode,
      submittedAt: input.submittedAt,
      totalEarned,
      totalPossible,
    },
    rows: [...rows].sort((a, b) => order(a.bin) - order(b.bin) || a.qNumber - b.qNumber),
    binCounts,
    footer: {
      average: totalPossible ? Math.round((totalEarned / totalPossible) * 100) : 0,
      speedUp: rows.filter((r) => r.overTime).length,
      tips: rows.reduce((s, r) => s + r.hints, 0),
      theory: rows.reduce((s, r) => s + r.theory, 0),
      scaffold: binCounts.PINK,
      ai: rows.filter((r) => r.bin && !MASTERED.includes(r.bin)).length,
      notAttempted,
      marksWaiting,
      marksWaitingNote: rows.some((r) => r.reviewReason)
        ? 'Answers awaiting grading or teacher review are excluded from these marks.'
        : marksWaiting
          ? `Clear these on the first attempt and ${marksWaiting} mark${marksWaiting === 1 ? '' : 's'} come back to you.`
          : notAttempted
            ? 'Every question you reached is yours — the rest are still to try.'
            : 'Nothing left on the table — every mark in this paper is yours.',
    },
  };
}

/** One picker card, from the same rows the sheet is built from. */
export function sheetOption(
  input: Pick<
    SheetInput,
    | 'studentPaperId'
    | 'questions'
    | 'results'
    | 'paperTitle'
    | 'subject'
    | 'mode'
    | 'submittedAt'
    | 'pendingReviews'
  > & {
    paperId: string;
    date: string;
  },
): MasterySheetOption {
  const binCounts = emptyBinCounts();
  let earned = 0;
  let possible = 0;
  for (const q of input.questions) {
    const result = input.results.get(q.id);
    if (
      countsTowardMarks(
        Boolean(result),
        input.submittedAt !== null,
        !result && input.pendingReviews?.has(q.id),
      )
    )
      possible += q.maxMarks;
    if (!result) continue;
    binCounts[result.bin] += 1;
    earned += result.earnedMarks;
  }
  return {
    studentPaperId: input.studentPaperId,
    paperId: input.paperId,
    title: input.paperTitle,
    subject: input.subject,
    mode: input.mode,
    date: input.date,
    // The same denominator as the sheet, so the card's figure is its Average.
    percentage: possible ? Math.round((earned / possible) * 100) : 0,
    binCounts,
  };
}
