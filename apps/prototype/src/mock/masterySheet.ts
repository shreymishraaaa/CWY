import type { Board, BinColor, Grade, PaperMode, QuestionType } from '@cwy/config/contracts';
import { gradeLabel } from '@cwy/config/contracts';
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
  maxMarks: number;
  marksObtained: number;
  secondsTaken: number;
  allocatedSeconds: number;
  overTime: boolean;
  topicName: string;
  subtopicId: string;
  subtopicName: string;
  descriptor: string;
  practisePapers: number;
  videos: number;
  hints: number;
  theory: number;
  taskCards: number;
  bin: BinColor;
  commonError: string | null;
}

export interface MasterySheetFooter {
  average: number;
  speedUp: number;
  tips: number;
  theory: number;
  scaffold: number;
  ai: number;
  marksWaiting: number;
  marksWaitingNote: string;
}

export interface MasterySheetHeader {
  studentPaperId: string;
  studentName: string;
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

export const DESCRIPTOR: Record<QuestionType, string> = {
  MCQ: 'Recall and identify the correct statement',
  SHORT_DESC: 'Define the term and give one example',
  MEDIUM_DESC: 'Explain the idea, with a diagram where it helps',
  LONG_DESC: 'Derive the result and state your assumptions',
  AUDIO: 'Read aloud and explain in your own words',
};

const HINTS_SPENT: Record<BinColor, number> = {
  GREEN: 0,
  PURPLE: 0,
  BLUE: 1,
  ORANGE: 2,
  PINK: 2,
};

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

function scopeFor(studentId: string): { board: Board; grade: Grade } {
  const rostered = studentById.get(studentId);
  if (rostered) return { board: rostered.board, grade: rostered.grade };
  const membership = currentPersona()?.account.membership;
  return { board: membership?.board ?? 'CBSE', grade: membership?.grade ?? 'TEN' };
}

function whoSatIt(studentId: string): { name: string; gradeSection: string } {
  const rostered = studentById.get(studentId);
  if (rostered) {
    return {
      name: rostered.name,
      gradeSection: `Grade ${gradeLabel(rostered.grade)} · ${rostered.section}`,
    };
  }
  const persona = currentPersona();
  const grade = persona?.account.membership?.grade;
  return {
    name: persona?.account.name ?? 'Student',
    gradeSection: grade ? `Grade ${gradeLabel(grade)}` : '—',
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
      practisePapers: subtopic.frequencyCount,
      videos: VIDEOS_WATCHED[bin],
      hints: HINTS_SPENT[bin],
      theory: THEORY_OPENS[bin],
      taskCards: REVIEW_CARDS[bin],
      bin,
      commonError: missedMarks > 0 ? (question.commonErrors[0]?.description ?? null) : null,
    };
  });

  const binCounts = emptyCounts();
  for (const row of rows) binCounts[row.bin] += 1;

  const totalEarned = rows.reduce((s, r) => s + r.marksObtained, 0);
  const totalPossible = rows.reduce((s, r) => s + r.maxMarks, 0);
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
      ai: rows.filter((r) => r.bin !== 'GREEN' && r.bin !== 'PURPLE').length,
      marksWaiting,
      marksWaitingNote: marksWaiting
        ? `Clear these on the first attempt and ${marksWaiting} mark${marksWaiting === 1 ? '' : 's'} come back to you.`
        : 'Nothing left on the table — every mark in this paper is yours.',
    },
  };
}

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
