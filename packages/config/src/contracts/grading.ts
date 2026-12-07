import type { BinColor } from '../constants';
import type { AnswerMethod } from './domain';

export const ANSWER_SCAN_MODEL = 'google/gemini-3.8-flash';

export const MIN_SCAN_CONFIDENCE = 0.8;

export const WRITTEN_PASS_SHARES: readonly {
  readonly upToMarks: number;
  readonly share: number;
}[] = [
  { upToMarks: 1, share: 1 },
  { upToMarks: 2, share: 0.5 },
  { upToMarks: Number.POSITIVE_INFINITY, share: 0.7 },
];

export function writtenPassMark(maxMarks: number): number {
  const band = WRITTEN_PASS_SHARES.find((b) => maxMarks <= b.upToMarks)!;
  return Math.round(maxMarks * band.share * 100) / 100;
}

export function passesWrittenAnswer(marks: number, maxMarks: number): boolean {
  return maxMarks > 0 && Number.isFinite(marks) && marks >= writtenPassMark(maxMarks);
}

export const MAX_SCAN_PAGES = 10;

export const MAX_SCAN_BYTES = 30 * 1024 * 1024;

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
  scanPages: number;
  scanConfidence: number | null;
  transcript: string | null;
  reviewReason: string;
  attemptIndex: number;
  maxMarks: number;
  teacherMarks: number | null;
  teacherBin: BinColor | null;
  resolutionState: 'waiting' | 'active' | 'failed' | null;
  createdAt: string;
}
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

export function scaledMarks(bin: BinColor, maxMarks: number, awardedMarks: number): number {
  const awarded = Number.isFinite(awardedMarks) ? awardedMarks : 0;
  return marksForBin(bin, Math.min(Math.max(awarded, 0), maxMarks));
}

export interface ResolveAnswerReviewResponse {
  jobId: string;
  resolved: boolean;
}

export interface WrittenAnswerTryDTO {
  attemptId: string;
  attemptIndex: number;
  answerMethod: AnswerMethod;
  typedAnswer: string | null;
  scanUrl: string | null;
  scanUrls: string[];
  transcript: string | null;
  scanConfidence: number | null;
  aiMarks: number | null;
  isCorrect: boolean | null;
  reviewReason: string | null;
  teacherMarks: number | null;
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
    markedByTeacher: boolean;
  } | null;
  canMark: boolean;
  pendingReviewId: string | null;
}
