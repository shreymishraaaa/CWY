/**
 * The paper's clock — when a timed sitting ends. Browser-safe, because the exam
 * screen counts down to the same moment the server enforces.
 *
 * A paper runs one of two clocks (`TimerMode`). ADVISORY shows the time and
 * never ends the sitting. ENFORCED ends it: at `startedAt + totalSeconds` the
 * exam screen submits the paper, the server refuses answers posted after it
 * (with a grace for one already on its way), and a worker sweep submits any
 * sitting whose student closed the tab before the clock ran out.
 *
 * The clock starts when the sitting is created and does not stop while the
 * student is away — a past paper is sat under real conditions, and a clock
 * that paused on a closed tab would be no limit at all.
 */
import type { TimerMode } from './domain';

/**
 * How long after the end an answer may still land, and how long the sweep
 * waits before it submits for the student. The exam screen submits at the end
 * itself; this only covers an answer — a scan, mostly — already uploading when
 * the clock ran out, and a student whose device clock runs a little slow.
 */
export const PAPER_CLOCK_GRACE_SECONDS = 60;

/**
 * Which clock a published paper runs. A past board paper (one with an exam
 * year) is sat as the board sets it: against the clock. Every other paper keeps
 * the advisory clock it had.
 */
export function timerModeForPaper(paper: { examYear: number | null | undefined }): TimerMode {
  return paper.examYear !== null && paper.examYear !== undefined ? 'ENFORCED' : 'ADVISORY';
}

/** Does this paper end its sittings when its time is up? */
export function paperClockEnforced(paper: { timerMode: TimerMode; totalSeconds: number }): boolean {
  return paper.timerMode === 'ENFORCED' && paper.totalSeconds > 0;
}

/** When a sitting of this paper ends. */
export function paperEndsAt(startedAt: Date, totalSeconds: number): Date {
  return new Date(startedAt.getTime() + totalSeconds * 1000);
}

/** Whole seconds left on a sitting's clock, never below zero. */
export function paperSecondsLeft(startedAt: Date, totalSeconds: number, now: Date): number {
  const left = (paperEndsAt(startedAt, totalSeconds).getTime() - now.getTime()) / 1000;
  return Math.max(0, Math.ceil(left));
}

/**
 * Past the end AND the grace: no answer is accepted any more, and the sitting
 * is submitted for the student.
 */
export function paperClockExpired(startedAt: Date, totalSeconds: number, now: Date): boolean {
  return (
    now.getTime() >=
    paperEndsAt(startedAt, totalSeconds).getTime() + PAPER_CLOCK_GRACE_SECONDS * 1000
  );
}

/**
 * A timed sitting's clock, as `GET /student-papers/:spId` reports it: the time
 * left counted by the server, which the exam screen counts down from. Null on
 * the response for a paper whose clock is advisory.
 */
export interface PaperClockDTO {
  totalSeconds: number;
  secondsLeft: number;
}
