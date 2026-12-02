import type { BinColor } from '@cwy/config';
import { marksForBin, passesWrittenAnswer, type AttemptJourney } from '@cwy/config/contracts';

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
 * The help a graded try opens: a light nudge (HINTS) after try 1, then our own
 * re-teach material (CONTENT: video and theory) after try 2 — after a wrong try
 * only on the original ladder, after every try on the similar-question journey
 * (`supportAfterAttempt`).
 *
 * Try 3's help is not a tier: it is the question's scaffold (`opensScaffold`,
 * persisted as `QuestionResult.scaffoldActive`), served from its own routes.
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
  //
  // `videos` — the three found for the question at upload — go with
  // `videoRef`: watching is the help for try 3, and a video teaches the idea,
  // not this question's answer.
  CONTENT: ['tipsText', 'strongHintText', 'videoRef', 'videos', 'theoryRef'],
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
 * The original ladder's tier mapping: the help a WRONG try opens, by index.
 * `supportAfterAttempt` is what callers ask; this is its SAME_QUESTION half.
 *
 * @param wrongAttemptIndex 1 → HINTS (before attempt 2), 2 → CONTENT (before 3).
 * @returns The unlocked support, or null if the index unlocks nothing.
 */
export function supportAfterWrongAttempt(wrongAttemptIndex: number): SupportUnlock | null {
  if (wrongAttemptIndex === 1) return SUPPORT_FOR_STATE.unlock_attempt_2 ?? null;
  if (wrongAttemptIndex === 2) return SUPPORT_FOR_STATE.unlock_attempt_3 ?? null;
  return null;
}

/**
 * The help a graded try opens, by journey. One rule for the live attempt
 * response, the AI-grading worker and the reload resolver.
 *
 * SAME_QUESTION — the original ladder: help only after a WRONG try, because it
 * is help for trying the same question again.
 *
 * SIMILAR_QUESTIONS — help after EVERY try, right or wrong (tips after try 1,
 * theory and explanation after try 2), because the question it explains is
 * done with: the next try, if any, is a different question.
 *
 * Try 3 opens no tier under either: its help is the scaffold (`opensScaffold`).
 */
export function supportAfterAttempt(
  journey: AttemptJourney,
  attemptIndex: number,
  isCorrect: boolean,
): SupportUnlock | null {
  if (journey === 'SAME_QUESTION') {
    return isCorrect ? null : supportAfterWrongAttempt(attemptIndex);
  }
  if (attemptIndex === 1) return SUPPORT_FOR_STATE.unlock_attempt_2 ?? null;
  if (attemptIndex === 2) return SUPPORT_FOR_STATE.unlock_attempt_3 ?? null;
  return null;
}

/**
 * The worked solution of the question a try showed. CONTENT carries it only
 * when that question will not be asked again in the sitting: the try closed
 * the question, or the next try shows a different, similar question. Asked
 * again — the original ladder, or no similar question left to give — it would
 * be the answer to the very next try.
 */
export const SOLUTION_FIELDS: readonly string[] = ['workedExamples'];

/** The fields to reveal for an unlocked tier, given whether its question comes back. */
export function revealedFields(support: SupportUnlock, questionAskedAgain: boolean): string[] {
  return support.tier === 'CONTENT' && !questionAskedAgain
    ? [...support.fields, ...SOLUTION_FIELDS]
    : [...support.fields];
}

/**
 * Does a closing try open the question's scaffold? Always on Pink. On a
 * SIMILAR_QUESTIONS sitting, also after a right third try (Orange): there the
 * scaffold is the third try's help, shown whatever the answer.
 */
export function opensScaffold(
  journey: AttemptJourney,
  attemptIndex: number,
  bin: BinColor,
): boolean {
  return bin === 'PINK' || (journey === 'SIMILAR_QUESTIONS' && attemptIndex >= MAX_ATTEMPTS);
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
  /**
   * The sitting's journey. It changes only the help a try opens and when the
   * scaffold opens — never the bucket or the marks. Defaults to SAME_QUESTION.
   */
  journey?: AttemptJourney;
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
   * The one rule for the scaffold rung (`opensScaffold`): the exam's scaffold
   * routes open on it, read back from `QuestionResult.scaffoldActive`.
   */
  activateScaffold: boolean;
  /** What the ladder does next. */
  nextState: LadderState;
  /** Due-date offset (ms) for the TaskCard, or null when not finalized. */
  dueOffsetMs: number | null;
  /**
   * The help this try opens (`supportAfterAttempt`). On a SAME_QUESTION sitting
   * only a wrong, non-final try opens any; on a SIMILAR_QUESTIONS sitting a
   * closing try 1 or 2 does too.
   */
  support: SupportUnlock | null;
}

export function decisionForBin(
  bin: BinColor,
  maxMarks: number,
  overTime = bin === 'PURPLE',
  activateScaffold = bin === 'PINK',
  support: SupportUnlock | null = null,
): BinDecision {
  return {
    bin,
    marks: marksForBin(bin, maxMarks),
    overTime,
    activateScaffold,
    nextState: 'finalized',
    dueOffsetMs: DUE_OFFSET_MS[bin],
    support,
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
 * The bucket depends on the try and its correctness alone, under either
 * journey: Green or Purple on try 1, Blue on try 2, Orange or Pink on try 3.
 *
 * @param attempt        The current attempt (index, correctness, time, journey).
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
  const journey = attempt.journey ?? 'SAME_QUESTION';

  if (!Number.isInteger(attemptIndex) || attemptIndex < 1 || attemptIndex > MAX_ATTEMPTS) {
    throw new RangeError(
      `attemptIndex must be an integer in 1..${MAX_ATTEMPTS}, got ${attemptIndex}`,
    );
  }

  // "Mark as unanswered": Pink at once, the scaffold opens, no try's help —
  // the same under either journey.
  if (skipped) return decisionForBin('PINK', question.maxMarks, false, true, null);

  const close = (bin: BinColor, overTime = false): BinDecision =>
    decisionForBin(
      bin,
      question.maxMarks,
      overTime,
      opensScaffold(journey, attemptIndex, bin),
      supportAfterAttempt(journey, attemptIndex, isCorrect),
    );

  switch (attemptIndex) {
    case 1: {
      if (!isCorrect) {
        return unlock('unlock_attempt_2');
      }
      const overTime = secondsTaken > question.allocatedSeconds;
      return close(overTime ? 'PURPLE' : 'GREEN', overTime);
    }

    case 2: {
      if (!isCorrect) {
        return unlock('unlock_attempt_3');
      }
      return close('BLUE');
    }

    case 3:
    default: {
      // Attempt 3 is terminal regardless of correctness.
      return close(isCorrect ? 'ORANGE' : 'PINK');
    }
  }
}

/**
 * The bucket a teacher's marks put a flagged try in.
 *
 * A teacher gives marks, not a bucket: marks at or above the question's pass
 * mark (`passesWrittenAnswer`, the same rule the AI's marks meet) make the try
 * a right one, and it lands where a right answer at that try lands — Green or
 * Purple (by the time it took) on try 1, Blue on try 2, Orange on try 3 —
 * through the ladder's own rule, so the two cannot disagree. Below the pass
 * mark is Pink. The marks themselves count exactly as given
 * (`finalizeAttempt`'s `teacherMarks`); the bucket only records how the
 * question was reached.
 */
export function binForTeacherMarks(input: {
  marks: number;
  maxMarks: number;
  attemptIndex: number;
  secondsTaken: number;
  allocatedSeconds: number;
}): BinColor {
  if (!passesWrittenAnswer(input.marks, input.maxMarks)) return 'PINK';
  return assignBin(
    { attemptIndex: input.attemptIndex, isCorrect: true, secondsTaken: input.secondsTaken },
    { allocatedSeconds: input.allocatedSeconds, maxMarks: 0 },
  ).bin!;
}
