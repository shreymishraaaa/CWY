import type { BinColor } from '@cwy/config';
import { marksForBin } from '@cwy/config/contracts';

/**
 * Attempt Ladder — pure, server-only bin assignment.
 *
 * This module contains NO I/O. It is the single source of truth for how an
 * attempt maps to a bin, marks, and the next ladder state. Callers invoke it
 * AFTER `isCorrect` is known, then persist the QuestionResult and TaskCard via
 * `finalizeAttempt`. Keeping it pure makes it exhaustively unit testable — see
 * `binAssignment.test.ts`.
 *
 * Note that `DUE_OFFSET_MS` here is a *separate* mechanism from SM-2. This is the
 * first due date assigned when a question is finalized in an exam; `sm2.ts` takes
 * over for every subsequent review of the resulting task card.
 */

export const MAX_ATTEMPTS = 3;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Spaced-repetition due-date offset (ms from now) per terminal bin. */
export const DUE_OFFSET_MS: Record<BinColor, number> = {
  PINK: 4 * HOUR_MS,
  ORANGE: 24 * HOUR_MS,
  BLUE: 72 * HOUR_MS,
  PURPLE: 14 * DAY_MS,
  GREEN: 14 * DAY_MS,
};

export type LadderState = 'finalized' | 'unlock_attempt_2' | 'unlock_attempt_3';

/**
 * Support tier revealed when an attempt unlocks the next rung. The ladder gives
 * progressively more help: a light nudge (HINTS) before attempt 2, then our own
 * re-teach material (CONTENT: video and theory) before attempt 3.
 *
 * The last rung is not a tier, because no attempt follows it: a ladder that
 * closes in Pink opens the question's scaffold (`activateScaffold`, persisted as
 * `QuestionResult.scaffoldActive`), which the exam serves from its own routes.
 */
export type SupportTier = 'HINTS' | 'CONTENT';

/**
 * Which `Question` fields each tier is allowed to surface, in display order.
 * The route reveals ONLY these fields, and ONLY at the moment the tier unlocks —
 * never in the initial question payload (keeps hints/answers off the wire early).
 */
export const SUPPORT_FIELDS: Record<SupportTier, readonly string[]> = {
  HINTS: ['tipsText'],
  // `tipsText` again: a question carries one hint now, and it stays on screen
  // for the last try. Nothing new is revealed — HINTS already sent it.
  //
  // Never `workedExamples` here. It is the question's own worked solution, and
  // CONTENT unlocks BEFORE the third try at that same question: the exam never
  // drew it, but it sat in the response for anyone reading the network tab.
  CONTENT: ['tipsText', 'strongHintText', 'videoRef', 'theoryRef'],
};

export interface SupportUnlock {
  tier: SupportTier;
  /** Question field names the client may now reveal for this tier. */
  fields: readonly string[];
}

/** Map an open (non-finalized) ladder state to the support it unlocks. */
const SUPPORT_FOR_STATE: Partial<Record<LadderState, SupportUnlock>> = {
  unlock_attempt_2: { tier: 'HINTS', fields: SUPPORT_FIELDS.HINTS },
  unlock_attempt_3: { tier: 'CONTENT', fields: SUPPORT_FIELDS.CONTENT },
};

/**
 * Resolve the support unlocked AFTER a given attempt was answered wrong, by
 * attempt index. Single source of truth for both the live attempt response and
 * the reload-time resolver endpoint — keeps the tier mapping in one place.
 *
 * @param wrongAttemptIndex 1 → HINTS (before attempt 2), 2 → CONTENT (before 3).
 * @returns The unlocked support, or null if the index unlocks nothing.
 */
export function supportAfterWrongAttempt(wrongAttemptIndex: number): SupportUnlock | null {
  if (wrongAttemptIndex === 1) return SUPPORT_FOR_STATE.unlock_attempt_2 ?? null;
  if (wrongAttemptIndex === 2) return SUPPORT_FOR_STATE.unlock_attempt_3 ?? null;
  return null;
}

export interface AttemptInput {
  /** 1-based attempt number on the ladder (1..3). */
  attemptIndex: number;
  /** Whether this attempt's answer is correct. */
  isCorrect: boolean;
  /** Wall-clock seconds the student spent on this question. */
  secondsTaken: number;
  /** Student explicitly chose not to attempt further; finalize Pink immediately. */
  skipped?: boolean;
}

export interface QuestionGradingMeta {
  /** Time budget for a "fast" first-attempt correct (GREEN vs PURPLE). */
  allocatedSeconds: number;
  /** Full marks for the question. */
  maxMarks: number;
}

export interface BinDecision {
  /** Terminal bin, or null when the ladder is not yet finalized. */
  bin: BinColor | null;
  /** Earned marks, or null when not yet finalized. */
  marks: number | null;
  /** True only on a first-attempt-correct that exceeded allocatedSeconds. */
  overTime: boolean;
  /**
   * True only on a PINK terminal (all 3 attempts wrong, or closed unanswered).
   * The one rule for the scaffold rung: the exam's scaffold routes open on it.
   */
  activateScaffold: boolean;
  /** What the ladder does next. */
  nextState: LadderState;
  /** Due-date offset (ms) for the TaskCard, or null when not finalized. */
  dueOffsetMs: number | null;
  /**
   * Support tier unlocked by this (wrong) attempt — HINTS before attempt 2,
   * CONTENT before attempt 3. Null on a finalized ladder (nothing more to reveal).
   */
  support: SupportUnlock | null;
}

export function decisionForBin(
  bin: BinColor,
  maxMarks: number,
  overTime = bin === 'PURPLE',
): BinDecision {
  return {
    bin,
    marks: marksForBin(bin, maxMarks),
    overTime,
    activateScaffold: bin === 'PINK',
    nextState: 'finalized',
    dueOffsetMs: DUE_OFFSET_MS[bin],
    support: null,
  };
}

/** Build the open-ladder decision for a wrong, non-terminal attempt. */
function unlock(nextState: 'unlock_attempt_2' | 'unlock_attempt_3'): BinDecision {
  return {
    bin: null,
    marks: null,
    overTime: false,
    activateScaffold: false,
    nextState,
    dueOffsetMs: null,
    support: SUPPORT_FOR_STATE[nextState] ?? null,
  };
}

/**
 * Map an attempt to its ladder outcome.
 *
 * @param attempt        The current attempt (index, correctness, time).
 * @param question       Grading metadata (allocatedSeconds, maxMarks).
 * @param _priorAttempts Earlier attempts for this question. Not required by the
 *                       current rules (attemptIndex carries the state) but kept
 *                       in the signature for forward-compatibility and so the
 *                       caller's intent is explicit.
 * @throws RangeError    When attemptIndex is outside 1..MAX_ATTEMPTS.
 */
export function assignBin(
  attempt: AttemptInput,
  question: QuestionGradingMeta,
  _priorAttempts: AttemptInput[] = [],
): BinDecision {
  const { attemptIndex, isCorrect, secondsTaken, skipped } = attempt;

  if (!Number.isInteger(attemptIndex) || attemptIndex < 1 || attemptIndex > MAX_ATTEMPTS) {
    throw new RangeError(
      `attemptIndex must be an integer in 1..${MAX_ATTEMPTS}, got ${attemptIndex}`,
    );
  }

  if (skipped) return decisionForBin('PINK', question.maxMarks, false);

  switch (attemptIndex) {
    case 1: {
      if (!isCorrect) {
        return unlock('unlock_attempt_2');
      }
      const overTime = secondsTaken > question.allocatedSeconds;
      return decisionForBin(overTime ? 'PURPLE' : 'GREEN', question.maxMarks, overTime);
    }

    case 2: {
      if (!isCorrect) {
        return unlock('unlock_attempt_3');
      }
      return decisionForBin('BLUE', question.maxMarks, false);
    }

    case 3:
    default: {
      // Attempt 3 is terminal regardless of correctness.
      return isCorrect
        ? decisionForBin('ORANGE', question.maxMarks, false)
        : decisionForBin('PINK', question.maxMarks, false);
    }
  }
}
