import { describe, expect, it } from 'vitest';
import {
  PAPER_CLOCK_GRACE_SECONDS,
  paperClockEnforced,
  paperClockExpired,
  paperEndsAt,
  paperSecondsLeft,
  timerModeForPaper,
} from './paperClock';

const start = new Date('2026-12-01T10:00:00.000Z');
const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);

describe('which clock a paper runs', () => {
  it('a past board paper is sat against its clock', () => {
    expect(timerModeForPaper({ examYear: 2024 })).toBe('ENFORCED');
  });

  it('every other paper keeps the advisory clock', () => {
    expect(timerModeForPaper({ examYear: null })).toBe('ADVISORY');
    expect(timerModeForPaper({ examYear: undefined })).toBe('ADVISORY');
  });

  it('a paper with no time cannot end its sittings', () => {
    expect(paperClockEnforced({ timerMode: 'ENFORCED', totalSeconds: 0 })).toBe(false);
    expect(paperClockEnforced({ timerMode: 'ADVISORY', totalSeconds: 3600 })).toBe(false);
    expect(paperClockEnforced({ timerMode: 'ENFORCED', totalSeconds: 3600 })).toBe(true);
  });
});

describe('when a timed sitting ends', () => {
  it('ends its total time after it started', () => {
    expect(paperEndsAt(start, 5400).toISOString()).toBe('2026-12-01T11:30:00.000Z');
  });

  it('counts the time left down to zero, never below', () => {
    expect(paperSecondsLeft(start, 600, at(0))).toBe(600);
    expect(paperSecondsLeft(start, 600, at(599.2))).toBe(1);
    expect(paperSecondsLeft(start, 600, at(600))).toBe(0);
    expect(paperSecondsLeft(start, 600, at(9_999))).toBe(0);
  });

  it('takes answers through the grace, and none after it', () => {
    expect(paperClockExpired(start, 600, at(600))).toBe(false);
    expect(paperClockExpired(start, 600, at(600 + PAPER_CLOCK_GRACE_SECONDS - 1))).toBe(false);
    expect(paperClockExpired(start, 600, at(600 + PAPER_CLOCK_GRACE_SECONDS))).toBe(true);
  });
});
