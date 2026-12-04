import type { BinColor } from '@cwy/config';
import { marksForBin, passesWrittenAnswer, type AttemptJourney } from '@cwy/config/contracts';

export const MAX_ATTEMPTS = 3;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const DUE_OFFSET_MS: Record<BinColor, number> = {
  PINK: 4 * HOUR_MS,
  ORANGE: 24 * HOUR_MS,
  BLUE: 72 * HOUR_MS,
  PURPLE: 14 * DAY_MS,
  GREEN: 14 * DAY_MS,
};

export type LadderState = 'finalized' | 'unlock_attempt_2' | 'unlock_attempt_3';

export type SupportTier = 'HINTS' | 'CONTENT';

export const SUPPORT_FIELDS: Record<SupportTier, readonly string[]> = {
  HINTS: ['tipsText'],
  CONTENT: ['tipsText', 'strongHintText', 'videoRef', 'videos', 'theoryRef'],
};

export interface SupportUnlock {
  tier: SupportTier;
  fields: readonly string[];
}

const SUPPORT_FOR_STATE: Partial<Record<LadderState, SupportUnlock>> = {
  unlock_attempt_2: { tier: 'HINTS', fields: SUPPORT_FIELDS.HINTS },
  unlock_attempt_3: { tier: 'CONTENT', fields: SUPPORT_FIELDS.CONTENT },
};

export function supportAfterWrongAttempt(wrongAttemptIndex: number): SupportUnlock | null {
  if (wrongAttemptIndex === 1) return SUPPORT_FOR_STATE.unlock_attempt_2 ?? null;
  if (wrongAttemptIndex === 2) return SUPPORT_FOR_STATE.unlock_attempt_3 ?? null;
  return null;
}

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

export const SOLUTION_FIELDS: readonly string[] = ['workedExamples'];

export function revealedFields(support: SupportUnlock, questionAskedAgain: boolean): string[] {
  return support.tier === 'CONTENT' && !questionAskedAgain
    ? [...support.fields, ...SOLUTION_FIELDS]
    : [...support.fields];
}

export function opensScaffold(
  journey: AttemptJourney,
  attemptIndex: number,
  bin: BinColor,
): boolean {
  return bin === 'PINK' || (journey === 'SIMILAR_QUESTIONS' && attemptIndex >= MAX_ATTEMPTS);
}

export interface AttemptInput {
  attemptIndex: number;
  isCorrect: boolean;
  secondsTaken: number;
  skipped?: boolean;
  journey?: AttemptJourney;
}

export interface QuestionGradingMeta {
  allocatedSeconds: number;
  maxMarks: number;
}

export interface BinDecision {
  bin: BinColor | null;
  marks: number | null;
  overTime: boolean;
  activateScaffold: boolean;
  nextState: LadderState;
  dueOffsetMs: number | null;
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
      return close(isCorrect ? 'ORANGE' : 'PINK');
    }
  }
}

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
