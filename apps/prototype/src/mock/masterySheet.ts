/**
 * The mastery sheet — the prototype's ONE student report.
 *
 * It replaces the five-tab report in `apps/web` with the single grid the paper
 * mock-up describes: five bin bands down the left rail, one row per question,
 * and a footer that totals the support the student leaned on. Everything a tab
 * used to own — marks, question view, topics, time — is a column here, so the
 * student reads one sheet instead of comparing five.
 *
 * Prototype-only. `apps/web` is untouched; `@/pages/ReportPage` is shadowed in
 * vite.config.ts, which is what makes this the only report a paper can land on.
 *
 * Every number is DERIVED, never rolled: marks and bins come from `binFor()`
 * like the rest of the mock world, and the support counts come from the attempt
 * ladder the bin already encodes. A Blue question took two attempts, so it spent
 * one hint — that is not a guess, it is what Blue means. This is why the sheet,
 * the dashboard and the teacher's matrix agree with each other.
 */
import type { Board, BinColor, Grade, PaperMode, QuestionType } from '@cwy/config/contracts';
import {
  BIN_ORDER,
  attemptsFor,
  chapterById,
  getStudentPaper,
  paperById,
  papersFor,
  questionById,
  resultsFor,
  studentById,
  studentPaperId,
  subtopicById,
} from '~/mock/data';
import { currentPersona } from '~/mock/personas';

export interface MasterySheetRow {
  questionId: string;
  qNumber: number;
  questionText: string;
  type: QuestionType;
  /** Maximum marks — the MM column. */
  maxMarks: number;
  /** Marks obtained — the MO column. */
  marksObtained: number;
  secondsTaken: number;
  allocatedSeconds: number;
  overTime: boolean;
  /** A CHAPTER. The UI says Topic; the schema says chapter. See AGENTS.md. */
  topicName: string;
  /** What the tutor and scaffold links are scoped to — both take a sub-topic. */
  subtopicId: string;
  subtopicName: string;
  /** What the question asked the student to DO, not what it was about. */
  descriptor: string;
  practisePapers: number;
  videos: number;
  hints: number;
  theory: number;
  taskCards: number;
  bin: BinColor;
  /**
   * What went wrong, for this child, on this question.
   *
   * Deliberately NOT how many others got it wrong. The sheet is the one
   * document a student and a teacher read together, so a cohort count here is
   * a class comparison on a student's own report — the one thing the client
   * ruled out. The teacher still gets the frequency where it belongs: the
   * class report's per-question band split and its re-teach names.
   */
  commonError: string | null;
}

export interface MasterySheetFooter {
  /** Percentage of the paper's marks earned. */
  average: number;
  /** Questions that ran past their allocated time. */
  speedUp: number;
  /** Light hints spent. */
  tips: number;
  /** Theory pages opened. */
  theory: number;
  /** Questions that fell through to the scaffold path. */
  scaffold: number;
  /** Questions worth taking to the tutor — Blue, Orange and Pink only. */
  ai: number;
  /** Marks still recoverable by clearing these questions on attempt one. */
  marksWaiting: number;
  marksWaitingNote: string;
}

export interface MasterySheetHeader {
  studentPaperId: string;
  studentName: string;
  /** "Grade 10 · A", or just the grade for a B2C student with no section. */
  gradeSection: string;
  subject: string;
  paperTitle: string;
  board: Board;
  grade: Grade;
  mode: PaperMode;
  submittedAt: string | null;
  totalEarned: number;
  totalPossible: number;
}

export interface MasterySheetReport {
  header: MasterySheetHeader;
  rows: MasterySheetRow[];
  binCounts: Record<BinColor, number>;
  footer: MasterySheetFooter;
}

/** One entry in the Progress tab's paper picker. */
export interface MasterySheetOption {
  studentPaperId: string;
  paperId: string;
  title: string;
  subject: string;
  mode: PaperMode;
  date: string;
  percentage: number;
  binCounts: Record<BinColor, number>;
}

const GRADE_LABEL: Record<string, string> = { TEN: '10', TWELVE: '12' };

/**
 * What the question asked the student to DO.
 *
 * The Sub-Topic column already says what it was about, so repeating the syllabus
 * line here would spend the widest column on the sheet saying it twice. The
 * question type is the only thing that tells a student why one question was
 * worth five marks and its neighbour one.
 */
export const DESCRIPTOR: Record<QuestionType, string> = {
  MCQ: 'Recall and identify the correct statement',
  SHORT_DESC: 'Define the term and give one example',
  MEDIUM_DESC: 'Explain the idea, with a diagram where it helps',
  LONG_DESC: 'Derive the result and state your assumptions',
  AUDIO: 'Read aloud and explain in your own words',
};

/**
 * Hints spent, read off the attempt ladder.
 *
 * A bin IS an attempt count (`BIN_ATTEMPTS`), and every attempt past the first
 * unlocks one rung of the ladder — so hints spent is attempts minus one. Green
 * and Purple were first-attempt solves and spent none.
 */
const HINTS_SPENT: Record<BinColor, number> = {
  GREEN: 0,
  PURPLE: 0,
  BLUE: 1,
  ORANGE: 2,
  PINK: 2,
};

/** Re-teach content opens at rung three, which is where Orange and Pink land. */
const THEORY_OPENS: Record<BinColor, number> = {
  GREEN: 0,
  PURPLE: 0,
  BLUE: 0,
  ORANGE: 1,
  PINK: 1,
};

const VIDEOS_WATCHED: Record<BinColor, number> = {
  GREEN: 0,
  PURPLE: 0,
  BLUE: 0,
  ORANGE: 1,
  PINK: 2,
};

/** Anything short of a fast first-attempt solve leaves a card in the queue. */
const REVIEW_CARDS: Record<BinColor, number> = {
  GREEN: 0,
  PURPLE: 1,
  BLUE: 1,
  ORANGE: 1,
  PINK: 1,
};

const emptyCounts = (): Record<BinColor, number> => ({
  GREEN: 0,
  PURPLE: 0,
  BLUE: 0,
  ORANGE: 0,
  PINK: 0,
});

/** Which curriculum this student's papers come from. */
function scopeFor(studentId: string): { board: Board; grade: Grade } {
  const rostered = studentById.get(studentId);
  if (rostered) return { board: rostered.board, grade: rostered.grade };
  const membership = currentPersona()?.account.membership;
  return { board: membership?.board ?? 'CBSE', grade: membership?.grade ?? 'TEN' };
}

/** Who sat this paper, and in which class — blank rather than wrong if unknown. */
function whoSatIt(studentId: string): { name: string; gradeSection: string } {
  const rostered = studentById.get(studentId);
  if (rostered) {
    return {
      name: rostered.name,
      gradeSection: `Grade ${GRADE_LABEL[rostered.grade] ?? rostered.grade} · ${rostered.section}`,
    };
  }
  // A B2C student belongs to no classroom, so there is no section to print.
  const persona = currentPersona();
  const grade = persona?.account.membership?.grade;
  return {
    name: persona?.account.name ?? 'Student',
    gradeSection: grade ? `Grade ${GRADE_LABEL[grade] ?? grade}` : '—',
  };
}

export function buildMasterySheet(spId: string): MasterySheetReport | null {
  const sp = getStudentPaper(spId);
  if (!sp) return null;
  const paper = paperById.get(sp.paperId);
  if (!paper) return null;

  const who = whoSatIt(sp.studentId);
  const attempts = attemptsFor(sp);

  const rows: MasterySheetRow[] = resultsFor(sp).map((result, i) => {
    const question = questionById.get(result.questionId)!;
    const subtopic = subtopicById.get(question.subtopicId)!;
    const chapter = chapterById.get(subtopic.chapterId)!;
    const bin = result.finalBin;
    const secondsTaken = attempts
      .filter((a) => a.questionId === result.questionId)
      .reduce((sum, a) => sum + a.secondsTaken, 0);
    const missedMarks = question.maxMarks - result.earnedMarks;

    return {
      questionId: question.id,
      qNumber: i + 1,
      questionText: question.text,
      type: question.type,
      maxMarks: question.maxMarks,
      marksObtained: result.earnedMarks,
      secondsTaken,
      allocatedSeconds: question.allocatedSeconds,
      overTime: result.overTime,
      topicName: chapter.name,
      subtopicId: subtopic.id,
      subtopicName: subtopic.name,
      descriptor: DESCRIPTOR[question.type],
      // How often this sub-topic has come up in the board papers on file — the
      // honest answer to "how much practice is waiting for me here".
      practisePapers: subtopic.frequencyCount,
      videos: VIDEOS_WATCHED[bin],
      hints: HINTS_SPENT[bin],
      theory: THEORY_OPENS[bin],
      taskCards: REVIEW_CARDS[bin],
      bin,
      // A question that scored full marks has no error left to analyse.
      // A teacher's own question may carry no mistakes yet — an uploaded paper
      // arrives without them — and the sheet must not fall over on it.
      commonError: missedMarks > 0 ? (question.commonErrors[0]?.description ?? null) : null,
    };
  });

  const binCounts = emptyCounts();
  for (const row of rows) binCounts[row.bin] += 1;

  const totalEarned = rows.reduce((s, r) => s + r.marksObtained, 0);
  const totalPossible = rows.reduce((s, r) => s + r.maxMarks, 0);
  // Green and Purple are already fully mastered — what's still recoverable is
  // only ever sitting in Blue, Orange or Pink, so this sums those three bands
  // directly rather than subtracting totals, which would say the same thing but
  // not show its own working.
  const marksWaiting = rows
    .filter((r) => r.bin === 'BLUE' || r.bin === 'ORANGE' || r.bin === 'PINK')
    .reduce((s, r) => s + (r.maxMarks - r.marksObtained), 0);

  return {
    header: {
      studentPaperId: spId,
      studentName: who.name,
      gradeSection: who.gradeSection,
      subject: paper.subjectName,
      paperTitle: paper.title,
      board: paper.board,
      grade: paper.grade,
      mode: paper.mode,
      submittedAt: sp.submittedAt,
      totalEarned,
      totalPossible,
    },
    // Best bin first, serial order within a bin — the sheet's rail reads
    // Green → Pink top to bottom, so the rows have to arrive in that order.
    rows: [...rows].sort(
      (a, b) => BIN_ORDER.indexOf(a.bin) - BIN_ORDER.indexOf(b.bin) || a.qNumber - b.qNumber,
    ),
    binCounts,
    footer: {
      average: totalPossible ? Math.round((totalEarned / totalPossible) * 100) : 0,
      speedUp: rows.filter((r) => r.overTime).length,
      tips: rows.reduce((s, r) => s + r.hints, 0),
      theory: rows.reduce((s, r) => s + r.theory, 0),
      scaffold: binCounts.PINK,
      // Green and Purple are already mastered, so there is nothing left for the
      // tutor to walk through — see MasterySheet's per-row "Ask tutor" cell.
      ai: rows.filter((r) => r.bin !== 'GREEN' && r.bin !== 'PURPLE').length,
      marksWaiting,
      marksWaitingNote: marksWaiting
        ? `Clear these on the first attempt and ${marksWaiting} mark${marksWaiting === 1 ? '' : 's'} come back to you.`
        : 'Nothing left on the table — every mark in this paper is yours.',
    },
  };
}

/**
 * Every sheet this student can open, newest paper first.
 *
 * The Progress tab is a sheet browser now, so it gets its own list rather than
 * borrowing the progress dashboard's — that one is shaped for a trend line and
 * carries no paper title, which is the one thing a picker has to show.
 *
 * Every paper in the student's scope resolves to a submitted attempt, which is
 * the mock world's standing rule (see `getStudentPaper`): pre-building the roster
 * × paper cross product would be thousands of rows to serve the few anyone opens.
 */
export function listMasterySheets(studentId: string): MasterySheetOption[] {
  const { board, grade } = scopeFor(studentId);

  return papersFor(board, grade)
    .map((paper): MasterySheetOption | null => {
      const sp = getStudentPaper(studentPaperId(studentId, paper.id));
      if (!sp) return null;

      const results = resultsFor(sp);
      const binCounts = emptyCounts();
      for (const r of results) binCounts[r.finalBin] += 1;

      const earned = results.reduce((s, r) => s + r.earnedMarks, 0);
      const possible = results.reduce(
        (s, r) => s + (questionById.get(r.questionId)?.maxMarks ?? 0),
        0,
      );

      return {
        studentPaperId: sp.id,
        paperId: paper.id,
        title: paper.title,
        subject: paper.subjectName,
        mode: paper.mode,
        date: paper.createdAt,
        percentage: possible ? Math.round((earned / possible) * 100) : 0,
        binCounts,
      };
    })
    .filter((o): o is MasterySheetOption => o !== null)
    .sort((a, b) => b.date.localeCompare(a.date));
}
