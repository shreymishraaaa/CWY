import type { TimerMode } from './domain';

export const PAPER_CLOCK_GRACE_SECONDS = 60;

export function timerModeForPaper(paper: { examYear: number | null | undefined }): TimerMode {
  return paper.examYear !== null && paper.examYear !== undefined ? 'ENFORCED' : 'ADVISORY';
}

export function paperClockEnforced(paper: { timerMode: TimerMode; totalSeconds: number }): boolean {
  return paper.timerMode === 'ENFORCED' && paper.totalSeconds > 0;
}

export function paperEndsAt(startedAt: Date, totalSeconds: number): Date {
  return new Date(startedAt.getTime() + totalSeconds * 1000);
}

export function paperSecondsLeft(startedAt: Date, totalSeconds: number, now: Date): number {
  const left = (paperEndsAt(startedAt, totalSeconds).getTime() - now.getTime()) / 1000;
  return Math.max(0, Math.ceil(left));
}

export function paperClockExpired(startedAt: Date, totalSeconds: number, now: Date): boolean {
  return (
    now.getTime() >=
    paperEndsAt(startedAt, totalSeconds).getTime() + PAPER_CLOCK_GRACE_SECONDS * 1000
  );
}

export interface PaperClockDTO {
  totalSeconds: number;
  secondsLeft: number;
}
