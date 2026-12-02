import type { BinColor } from '../constants';
import type { AnswerMethod } from './domain';

/**
 * The one model that reads a student's answer copy — a scan or a photo of a
 * written answer, read and graded in one call (`gradeAnswer`). Pinned in code,
 * not a setting: every answer of every class (CBSE and ICSE, 9 to 12) is read
 * by the same model, so a reading confidence means the same thing on every
 * paper, and a deployment cannot quietly swap in a cheaper reader. Changing it
 * is a code change, reviewed like one.
 */
export const ANSWER_SCAN_MODEL = 'google/gemini-3.8-flash';

/**
 * Confidence in reading the scan, independent of correctness or marking
 * confidence. Below it — or with no score at all — the answer is not graded:
 * it goes to the teacher, who gives the marks.
 */
export const MIN_SCAN_CONFIDENCE = 0.8;

/**
 * The pass mark of a written question, by its maximum: the share of its marks
 * an answer must earn to count as right. One mark is all or nothing; two need
 * half; three and more need 70%. Below it the try is not right — the next try
 * opens, or the question closes in Pink — whatever the marker's own yes or no.
 * Decided by the marks alone so that the same marks always mean the same
 * thing, from the AI and from a teacher. An MCQ is right by its key and has
 * none.
 */
export const WRITTEN_PASS_SHARES: readonly {
  readonly upToMarks: number;
  readonly share: number;
}[] = [
  { upToMarks: 1, share: 1 },
  { upToMarks: 2, share: 0.5 },
  { upToMarks: Number.POSITIVE_INFINITY, share: 0.7 },
];

/** The marks a written answer needs to pass, to the hundredth, as marks are kept. */
export function writtenPassMark(maxMarks: number): number {
  const band = WRITTEN_PASS_SHARES.find((b) => maxMarks <= b.upToMarks)!;
  return Math.round(maxMarks * band.share * 100) / 100;
}

/** Whether marks out of `maxMarks` pass a written question. */
export function passesWrittenAnswer(marks: number, maxMarks: number): boolean {
  return maxMarks > 0 && Number.isFinite(marks) && marks >= writtenPassMark(maxMarks);
}

/**
 * Pages one scanned answer may have. A long answer runs over several sides of
 * a copy; the pages are read and graded together, in the order the student
 * added them, as one answer.
 */
export const MAX_SCAN_PAGES = 10;

/**
 * Every page of one scan together, as the grader is sent them in one call. The
 * exam screen shrinks a photo before it uploads it, so even a ten-page answer
 * is several megabytes; past this, the answer goes to the teacher instead.
 */
export const MAX_SCAN_BYTES = 30 * 1024 * 1024;

/**
 * A scanned try's pages, in order. `scanKeys` holds every page; an attempt
 * from before pages has only `s3Key`, its one page. The one reading of both —
 * grading, the report drawer and the review queue all take pages from here.
 */
/** What the grader is told each page is, in the order the pages are attached. */
export function scanPageLabels(pages: number): string[] {
  return pages > 1 ? Array.from({ length: pages }, (_, i) => `Page ${i + 1} of ${pages}`) : [];
}

export function scanKeysOf(attempt: {
  s3Key?: string | null;
  scanKeys?: readonly string[] | null;
}): string[] {
  if (attempt.scanKeys?.length) return [...attempt.scanKeys];
  return attempt.s3Key ? [attempt.s3Key] : [];
}

export function answerReviewMessage(reason: string): string {
  return reason === 'low_scan_confidence'
    ? 'We could not read your scan confidently. Your answer is flagged for your teacher, who will give the marks. You can continue with the other questions.'
    : 'Your answer is flagged for your teacher, who will give the marks. You can continue with the other questions.';
}

export interface AnswerReviewDTO {
  id: string;
  studentPaperId: string;
  questionId: string;
  studentName: string;
  paperTitle: string;
  questionNumber: number;
  questionText: string;
  submittedAnswer: string | null;
  hasScan: boolean;
  /** How many pages the scan has; `GET …/scan` signs each of them. */
  scanPages: number;
  scanConfidence: number | null;
  /** What the scan model read in the scan, word for word; null for a typed answer. */
  transcript: string | null;
  reviewReason: string;
  attemptIndex: number;
  maxMarks: number;
  /** The marks a teacher gave, once saved — the bucket follows from them. */
  teacherMarks: number | null;
  teacherBin: BinColor | null;
  resolutionState: 'waiting' | 'active' | 'failed' | null;
  createdAt: string;
}
/** Shared by the automatic ladder and the teacher's marks preview. */
const MARKS_MULTIPLIER: Record<BinColor, number> = {
  GREEN: 1,
  PURPLE: 1,
  BLUE: 0.5,
  ORANGE: 0.25,
  PINK: 0,
};

export function marksForBin(bin: BinColor, maxMarks: number): number {
  return Math.round(maxMarks * MARKS_MULTIPLIER[bin] * 100) / 100;
}

/**
 * What an AI-graded written answer earns: the marks the grader awarded out of
 * the question's maximum, scaled by the bucket the try reached — in full on a
 * first try, half on a second, a quarter on a third, none when unsolved. The
 * same shares as `marksForBin`, applied to the marks the answer earned rather
 * than to the maximum. Awarded marks outside 0…max are held to it.
 */
export function scaledMarks(bin: BinColor, maxMarks: number, awardedMarks: number): number {
  const awarded = Number.isFinite(awardedMarks) ? awardedMarks : 0;
  return marksForBin(bin, Math.min(Math.max(awarded, 0), maxMarks));
}

export interface ResolveAnswerReviewResponse {
  jobId: string;
  resolved: boolean;
}

/**
 * One try at a written question, as the paper's report shows it to the student
 * and to a teacher who reads their work. The student's own work and what was
 * made of it — never the answer key.
 */
export interface WrittenAnswerTryDTO {
  attemptId: string;
  attemptIndex: number;
  answerMethod: AnswerMethod;
  /** The typed reply; null for a scan. */
  typedAnswer: string | null;
  /** A short-lived link to the scan's first page, or null when there is none. */
  scanUrl: string | null;
  /** Every page of the scan, in order — short-lived links. Empty for a typed answer. */
  scanUrls: string[];
  /** What the scan model read in the scan, word for word, layout kept. */
  transcript: string | null;
  /** The scan model's reading confidence, 0–1. */
  scanConfidence: number | null;
  /** The marks the AI awarded this try, out of the question's maximum. */
  aiMarks: number | null;
  /** The verdict: null while it is being graded or waits for a teacher. */
  isCorrect: boolean | null;
  /** Set while the try waits for a teacher, who gives its marks. */
  reviewReason: string | null;
  /** The marks a teacher gave this try, when it was flagged. */
  teacherMarks: number | null;
  /** The similar question this try showed, when it was not the paper's own. */
  servedQuestionText: string | null;
}

export interface WrittenAnswerDTO {
  questionId: string;
  questionNumber: number;
  questionText: string;
  maxMarks: number;
  tries: WrittenAnswerTryDTO[];
  result: {
    finalBin: BinColor;
    earnedMarks: number;
    /** True when a teacher gave or changed these marks. */
    markedByTeacher: boolean;
  } | null;
  /** The caller is a teacher who may give or change this question's marks. */
  canMark: boolean;
  /** The flagged try whose marks a teacher gives (`/answer-reviews/:id/resolve`). */
  pendingReviewId: string | null;
}
