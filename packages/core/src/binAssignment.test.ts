import {
  assignBin,
  DUE_OFFSET_MS,
  MAX_ATTEMPTS,
  SUPPORT_FIELDS,
  supportAfterWrongAttempt,
  type AttemptInput,
  type QuestionGradingMeta,
} from './binAssignment';

const Q: QuestionGradingMeta = { allocatedSeconds: 60, maxMarks: 10 };

function attempt(attemptIndex: number, isCorrect: boolean, secondsTaken: number): AttemptInput {
  return { attemptIndex, isCorrect, secondsTaken };
}

describe('assignBin — the 8 ladder paths', () => {
  test('1) Attempt 1 correct, on time → GREEN, full marks, finalized', () => {
    const d = assignBin(attempt(1, true, 60), Q);
    expect(d.bin).toBe('GREEN');
    expect(d.marks).toBe(10);
    expect(d.overTime).toBe(false);
    expect(d.activateScaffold).toBe(false);
    expect(d.nextState).toBe('finalized');
    expect(d.dueOffsetMs).toBe(DUE_OFFSET_MS.GREEN);
  });

  test('2) Attempt 1 correct, over time → PURPLE, full marks, overTime flag', () => {
    const d = assignBin(attempt(1, true, 61), Q);
    expect(d.bin).toBe('PURPLE');
    expect(d.marks).toBe(10);
    expect(d.overTime).toBe(true);
    expect(d.nextState).toBe('finalized');
    expect(d.dueOffsetMs).toBe(DUE_OFFSET_MS.PURPLE);
  });

  test('3) Attempt 1 wrong → no bin, unlock attempt 2', () => {
    const d = assignBin(attempt(1, false, 30), Q);
    expect(d.bin).toBeNull();
    expect(d.marks).toBeNull();
    expect(d.nextState).toBe('unlock_attempt_2');
    expect(d.dueOffsetMs).toBeNull();
    expect(d.activateScaffold).toBe(false);
    expect(d.support).toEqual({ tier: 'HINTS', fields: SUPPORT_FIELDS.HINTS });
  });

  test('4) Attempt 2 correct → BLUE, half marks, finalized', () => {
    const d = assignBin(attempt(2, true, 200), Q);
    expect(d.bin).toBe('BLUE');
    expect(d.marks).toBe(5);
    expect(d.nextState).toBe('finalized');
    expect(d.dueOffsetMs).toBe(DUE_OFFSET_MS.BLUE);
  });

  test('5) Attempt 2 wrong → no bin, unlock attempt 3', () => {
    const d = assignBin(attempt(2, false, 200), Q);
    expect(d.bin).toBeNull();
    expect(d.marks).toBeNull();
    expect(d.nextState).toBe('unlock_attempt_3');
    expect(d.support).toEqual({ tier: 'CONTENT', fields: SUPPORT_FIELDS.CONTENT });
  });

  test('6) Attempt 3 correct → ORANGE, quarter marks, finalized', () => {
    const d = assignBin(attempt(3, true, 200), Q);
    expect(d.bin).toBe('ORANGE');
    expect(d.marks).toBe(2.5);
    expect(d.nextState).toBe('finalized');
    expect(d.dueOffsetMs).toBe(DUE_OFFSET_MS.ORANGE);
  });

  test('7) Attempt 3 wrong → PINK, zero marks, scaffold activated', () => {
    const d = assignBin(attempt(3, false, 200), Q);
    expect(d.bin).toBe('PINK');
    expect(d.marks).toBe(0);
    expect(d.activateScaffold).toBe(true);
    expect(d.nextState).toBe('finalized');
    expect(d.dueOffsetMs).toBe(DUE_OFFSET_MS.PINK);
  });

  test('8) overTime never set on attempts 2/3 even when slow', () => {
    expect(assignBin(attempt(2, true, 9999), Q).overTime).toBe(false);
    expect(assignBin(attempt(3, true, 9999), Q).overTime).toBe(false);
    expect(assignBin(attempt(3, false, 9999), Q).overTime).toBe(false);
  });
});

describe('assignBin — GREEN/PURPLE boundary', () => {
  test('secondsTaken exactly equal to allocatedSeconds is GREEN (≤)', () => {
    expect(assignBin(attempt(1, true, 60), Q).bin).toBe('GREEN');
  });
  test('one second over allocatedSeconds is PURPLE', () => {
    expect(assignBin(attempt(1, true, 61), Q).bin).toBe('PURPLE');
  });
  test('zero seconds is GREEN', () => {
    expect(assignBin(attempt(1, true, 0), Q).bin).toBe('GREEN');
  });
});

describe('assignBin — marks scaling with maxMarks', () => {
  const Q7: QuestionGradingMeta = { allocatedSeconds: 30, maxMarks: 7 };
  test('GREEN = maxMarks', () => expect(assignBin(attempt(1, true, 10), Q7).marks).toBe(7));
  test('BLUE = maxMarks × 0.5', () => expect(assignBin(attempt(2, true, 10), Q7).marks).toBe(3.5));
  test('ORANGE = maxMarks × 0.25 (rounded to 2dp)', () =>
    expect(assignBin(attempt(3, true, 10), Q7).marks).toBe(1.75));
  test('PINK = 0', () => expect(assignBin(attempt(3, false, 10), Q7).marks).toBe(0));
});

describe('assignBin — invalid attemptIndex', () => {
  test('attemptIndex 0 throws RangeError', () => {
    expect(() => assignBin(attempt(0, true, 10), Q)).toThrow(RangeError);
  });
  test('attemptIndex 4 (> MAX_ATTEMPTS) throws RangeError', () => {
    expect(() => assignBin(attempt(MAX_ATTEMPTS + 1, true, 10), Q)).toThrow(RangeError);
  });
  test('negative attemptIndex throws', () => {
    expect(() => assignBin(attempt(-1, false, 10), Q)).toThrow(RangeError);
  });
  test('non-integer attemptIndex throws', () => {
    expect(() => assignBin(attempt(1.5, true, 10), Q)).toThrow(RangeError);
  });
});

describe('assignBin — priorAttempts arg is accepted and inert', () => {
  test('passing prior attempts does not change the decision', () => {
    const priors = [attempt(1, false, 10), attempt(2, false, 20)];
    const d = assignBin(attempt(3, true, 30), Q, priors);
    expect(d.bin).toBe('ORANGE');
  });
  test('defaults to empty array when omitted', () => {
    expect(assignBin(attempt(1, true, 10), Q).bin).toBe('GREEN');
  });
});

describe('assignBin — progressive support unlock', () => {
  test('attempt 1 wrong unlocks HINTS (nudge before attempt 2)', () => {
    expect(assignBin(attempt(1, false, 30), Q).support).toEqual({
      tier: 'HINTS',
      fields: SUPPORT_FIELDS.HINTS,
    });
  });

  test('attempt 2 wrong unlocks CONTENT (our re-teach material before attempt 3)', () => {
    expect(assignBin(attempt(2, false, 30), Q).support).toEqual({
      tier: 'CONTENT',
      fields: SUPPORT_FIELDS.CONTENT,
    });
  });

  test('HINTS reveals the hint; CONTENT keeps it and adds the re-teach material', () => {
    expect(SUPPORT_FIELDS.HINTS).toEqual(['tipsText']);
    expect(SUPPORT_FIELDS.CONTENT).toEqual(['tipsText', 'strongHintText', 'videoRef', 'theoryRef']);
  });

  test('CONTENT never carries the worked solution of the question still to be tried', () => {
    expect(SUPPORT_FIELDS.CONTENT).not.toContain('workedExamples');
  });

  test('an explicit unanswered action finalizes Pink from any open attempt', () => {
    expect(assignBin({ ...attempt(1, false, 5), skipped: true }, Q)).toMatchObject({
      bin: 'PINK',
      marks: 0,
      nextState: 'finalized',
      activateScaffold: true,
    });
  });

  test('supportAfterWrongAttempt resolves the same tiers (used by the reload resolver)', () => {
    expect(supportAfterWrongAttempt(1)).toEqual({ tier: 'HINTS', fields: SUPPORT_FIELDS.HINTS });
    expect(supportAfterWrongAttempt(2)).toEqual({
      tier: 'CONTENT',
      fields: SUPPORT_FIELDS.CONTENT,
    });
    expect(supportAfterWrongAttempt(3)).toBeNull(); // terminal — scaffold, not a hint tier
    expect(supportAfterWrongAttempt(0)).toBeNull();
  });

  test('finalized decisions carry no support (nothing left to reveal)', () => {
    expect(assignBin(attempt(1, true, 10), Q).support).toBeNull(); // GREEN
    expect(assignBin(attempt(1, true, 999), Q).support).toBeNull(); // PURPLE
    expect(assignBin(attempt(2, true, 10), Q).support).toBeNull(); // BLUE
    expect(assignBin(attempt(3, true, 10), Q).support).toBeNull(); // ORANGE
    expect(assignBin(attempt(3, false, 10), Q).support).toBeNull(); // PINK
  });
});

describe('DUE_OFFSET_MS — spaced-repetition schedule', () => {
  test('PINK = 4h, ORANGE = 24h, BLUE = 72h, GREEN/PURPLE = 14d', () => {
    const H = 60 * 60 * 1000;
    expect(DUE_OFFSET_MS.PINK).toBe(4 * H);
    expect(DUE_OFFSET_MS.ORANGE).toBe(24 * H);
    expect(DUE_OFFSET_MS.BLUE).toBe(72 * H);
    expect(DUE_OFFSET_MS.PURPLE).toBe(14 * 24 * H);
    expect(DUE_OFFSET_MS.GREEN).toBe(14 * 24 * H);
  });
});
