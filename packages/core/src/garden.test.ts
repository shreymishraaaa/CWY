/**
 * Garden streak rules.
 *
 * These had no tests in the old codebase, where they lived inline in a route
 * handler. They earn tests here because the failure modes are asymmetric and
 * both bad: a bug that hands out free freezes devalues the streak, and a bug
 * that misses a legitimate freeze destroys a streak a student earned.
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FREEZE,
  FREEZE_MILESTONE,
  HISTORY_CAP,
  MAX_DAILY_XP,
  MAX_FREEZE,
  applyWatering,
  toGardenDTO,
} from './garden';
import { istDayKey } from '@cwy/config';

/** Noon IST-ish, so day arithmetic never lands on a boundary by accident. */
const NOW = new Date('2026-06-10T06:30:00.000Z');
const daysBefore = (n: number): Date => new Date(NOW.getTime() - n * 864e5);

const row = (over: Partial<Parameters<typeof applyWatering>[0]> = {}) => ({
  streak: 5,
  longestStreak: 9,
  lastActive: daysBefore(1),
  todayXP: 0,
  activeDays: [],
  freezeCredits: DEFAULT_FREEZE,
  freezeUsedOn: [],
  ...(over as object),
});

describe('applyWatering — first ever water', () => {
  it('starts the streak at 1', () => {
    const out = applyWatering(null, 40, NOW);
    expect(out.streak).toBe(1);
    expect(out.todayXP).toBe(40);
    expect(out.freezeCredits).toBe(DEFAULT_FREEZE);
    expect(out.activeDays).toEqual([istDayKey(NOW)]);
  });
});

describe('applyWatering — same IST day', () => {
  it('accumulates XP without advancing the streak', () => {
    const out = applyWatering(row({ lastActive: NOW, streak: 5, todayXP: 60 }), 30, NOW);
    expect(out.streak).toBe(5);
    expect(out.todayXP).toBe(90);
  });

  it('caps accumulated XP at the daily ceiling', () => {
    const out = applyWatering(row({ lastActive: NOW, todayXP: 480 }), 1_000, NOW);
    expect(out.todayXP).toBe(MAX_DAILY_XP);
  });

  it('does not re-append today to history', () => {
    const today = istDayKey(NOW);
    const out = applyWatering(row({ lastActive: NOW, activeDays: [today] }), 10, NOW);
    expect(out.activeDays).toEqual([today]);
  });
});

describe('applyWatering — consecutive day', () => {
  it('advances the streak and resets daily XP', () => {
    const out = applyWatering(row({ streak: 5, todayXP: 300 }), 50, NOW);
    expect(out.streak).toBe(6);
    expect(out.todayXP).toBe(50);
  });

  it('raises the longest streak when it is beaten', () => {
    const out = applyWatering(row({ streak: 9, longestStreak: 9 }), 50, NOW);
    expect(out.streak).toBe(10);
    expect(out.longestStreak).toBe(10);
  });

  it('leaves a higher longest streak alone', () => {
    const out = applyWatering(row({ streak: 3, longestStreak: 20 }), 50, NOW);
    expect(out.longestStreak).toBe(20);
  });
});

describe('applyWatering — gaps and freezes', () => {
  it('covers one missed day by spending a freeze', () => {
    const out = applyWatering(
      row({ streak: 8, lastActive: daysBefore(2), freezeCredits: 2 }),
      50,
      NOW,
    );
    expect(out.streak).toBe(9);
    expect(out.freezeCredits).toBe(1);
    expect(out.freezeUsedOn).toEqual([istDayKey(daysBefore(1))]);
  });

  it('covers two missed days by spending two freezes', () => {
    const out = applyWatering(
      row({ streak: 8, lastActive: daysBefore(3), freezeCredits: 2 }),
      50,
      NOW,
    );
    expect(out.streak).toBe(9);
    expect(out.freezeCredits).toBe(0);
    expect(out.freezeUsedOn).toHaveLength(2);
  });

  it('resets when the gap exceeds what a single return may cover', () => {
    const out = applyWatering(
      row({ streak: 30, lastActive: daysBefore(4), freezeCredits: 3 }),
      50,
      NOW,
    );
    expect(out.streak).toBe(1);
    // An uncoverable gap must not silently consume credits.
    expect(out.freezeCredits).toBe(3);
  });

  it('resets when there are not enough banked freezes', () => {
    const out = applyWatering(
      row({ streak: 12, lastActive: daysBefore(3), freezeCredits: 1 }),
      50,
      NOW,
    );
    expect(out.streak).toBe(1);
    expect(out.freezeCredits).toBe(1);
  });
});

describe('applyWatering — milestone awards', () => {
  it('awards a freeze when the streak newly reaches a multiple of 7', () => {
    const out = applyWatering(row({ streak: 6, freezeCredits: 0 }), 50, NOW);
    expect(out.streak).toBe(FREEZE_MILESTONE);
    expect(out.freezeCredits).toBe(1);
  });

  it('does not award again for more watering on the same day', () => {
    // Streak already 7 and unchanged, so the milestone must not re-fire.
    const out = applyWatering(row({ streak: 7, lastActive: NOW, freezeCredits: 1 }), 50, NOW);
    expect(out.streak).toBe(7);
    expect(out.freezeCredits).toBe(1);
  });

  it('never banks more than the ceiling', () => {
    const out = applyWatering(row({ streak: 13, freezeCredits: MAX_FREEZE }), 50, NOW);
    expect(out.streak).toBe(14);
    expect(out.freezeCredits).toBe(MAX_FREEZE);
  });
});

describe('history retention', () => {
  it('caps the active-day history', () => {
    const history = Array.from({ length: HISTORY_CAP }, (_, i) => istDayKey(daysBefore(i + 1)));
    const out = applyWatering(row({ activeDays: history }), 50, NOW);
    expect(out.activeDays).toHaveLength(HISTORY_CAP);
    expect(out.activeDays.at(-1)).toBe(istDayKey(NOW));
  });
});

describe('toGardenDTO', () => {
  it('produces sane defaults for a student with no row yet', () => {
    expect(toGardenDTO(null)).toEqual({
      streak: 0,
      longestStreak: 0,
      lastActive: null,
      todayXP: 0,
      history: [],
      dailyGoal: 100,
      freezeCredits: DEFAULT_FREEZE,
      frozenDays: [],
    });
  });

  it('renders lastActive as an IST day key, not a timestamp', () => {
    expect(toGardenDTO(row({ lastActive: NOW })).lastActive).toBe(istDayKey(NOW));
  });
});
