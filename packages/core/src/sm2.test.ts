/**
 * SM-2 parity suite: initial, review progression, failed recall, EF floor.
 *
 * Every golden value here is ported from `ai-service/tests/test_sm2.py`, which
 * was the only test coverage the algorithm had in the old codebase. Because the
 * scheduler existed twice (Python and an untested TypeScript mirror) and now
 * exists once, these numbers are what prove the surviving implementation matches
 * the one that was actually verified.
 *
 * Note on rounding: Python's `round()` is banker's rounding and `Math.round` is
 * not, so the two can disagree at exact `.5` boundaries. The interval ladder
 * below (1 / 6 / 15 / 38) happens to agree — 6×2.5=15 and 15×2.5=37.5 rounds to
 * 38 either way — but it is pinned here precisely so a future change to the ease
 * factor cannot quietly move an interval.
 */

import { describe, expect, it } from 'vitest';
import {
  BIN_QUALITY,
  INITIAL_EASE,
  MIN_EASE,
  computeInterval,
  qualityFromBin,
  scheduleBatch,
  scheduleCard,
  updateEaseFactor,
} from './sm2';

const NOW = new Date('2026-06-06T00:00:00.000Z');
const day = (iso: string): Date => new Date(iso);

// ───────────────────────── bin → quality ─────────────────────────

describe('qualityFromBin', () => {
  it.each([
    ['GREEN', 5],
    ['PURPLE', 4],
    ['BLUE', 3],
    ['ORANGE', 2],
    ['PINK', 0],
  ] as const)('maps %s to quality %i', (bin, q) => {
    expect(qualityFromBin(bin)).toBe(q);
  });

  it('throws on an unknown bin', () => {
    expect(() => qualityFromBin('MAGENTA')).toThrow(/Unknown bin color/);
  });

  it('covers every bin in the table', () => {
    expect(Object.keys(BIN_QUALITY)).toHaveLength(5);
  });
});

// ───────────────────────── ease factor ─────────────────────────

describe('updateEaseFactor', () => {
  it('increases on q=5 (delta = +0.1)', () => {
    expect(updateEaseFactor(2.5, 5)).toBeCloseTo(2.6, 10);
  });

  it('is unchanged on q=4 (delta = 0.1 - 0.10 = 0)', () => {
    expect(updateEaseFactor(2.5, 4)).toBeCloseTo(2.5, 10);
  });

  it('decreases on q=3 (delta = 0.1 - 2*0.12 = -0.14)', () => {
    expect(updateEaseFactor(2.5, 3)).toBeCloseTo(2.36, 10);
  });

  it('never drops below the floor across repeated failures', () => {
    let ef = 1.3;
    for (let i = 0; i < 10; i += 1) ef = updateEaseFactor(ef, 0);
    expect(ef).toBe(MIN_EASE);
  });

  it('clamps a computed sub-floor value from a low start', () => {
    // q=0 from 1.4 would compute below 1.3.
    expect(updateEaseFactor(1.4, 0)).toBe(MIN_EASE);
  });
});

// ───────────────────────── intervals ─────────────────────────

describe('computeInterval', () => {
  it('is one day for the first review', () => {
    expect(computeInterval(1, 2.5)).toBe(1);
  });

  it('is six days for the second', () => {
    expect(computeInterval(2, 2.5)).toBe(6);
  });

  it('compounds by the ease factor on the third: round(6 * 2.5) = 15', () => {
    expect(computeInterval(3, 2.5)).toBe(15);
  });

  it('compounds again on the fourth: round(15 * 2.5) = 38', () => {
    expect(computeInterval(4, 2.5)).toBe(38);
  });

  it('treats a review count of zero as one day', () => {
    expect(computeInterval(0, 2.5)).toBe(1);
  });
});

// ───────────────────────── scheduleCard ─────────────────────────

describe('scheduleCard', () => {
  it('schedules an initial GREEN card', () => {
    const out = scheduleCard({
      taskCardId: 't1',
      currentBin: 'GREEN',
      easeFactor: INITIAL_EASE,
      reviewCount: 0,
      now: NOW,
    });
    expect(out.newReviewCount).toBe(1);
    expect(out.intervalDays).toBe(1);
    expect(out.newEaseFactor).toBeCloseTo(2.6, 10);
    expect(out.newDueDate).toEqual(day('2026-06-07T00:00:00.000Z'));
  });

  it('schedules a second review from BLUE (a pass at q=3)', () => {
    const out = scheduleCard({
      taskCardId: 't2',
      currentBin: 'BLUE',
      easeFactor: 2.5,
      reviewCount: 1,
      now: NOW,
    });
    expect(out.newReviewCount).toBe(2);
    expect(out.intervalDays).toBe(6);
    expect(out.newEaseFactor).toBeCloseTo(2.36, 10);
    expect(out.newDueDate).toEqual(day('2026-06-12T00:00:00.000Z'));
  });

  it('resets the streak on a failed recall (PINK) but still lowers EF', () => {
    const out = scheduleCard({
      taskCardId: 't3',
      currentBin: 'PINK',
      easeFactor: 2.0,
      reviewCount: 5,
      now: NOW,
    });
    expect(out.newReviewCount).toBe(0);
    expect(out.intervalDays).toBe(1);
    // 2.0 + (-0.8) = 1.2, floored to 1.3.
    expect(out.newEaseFactor).toBe(MIN_EASE);
    expect(out.newDueDate).toEqual(day('2026-06-07T00:00:00.000Z'));
  });

  it('treats ORANGE (q=2) as a failed recall too', () => {
    const out = scheduleCard({
      taskCardId: 't4',
      currentBin: 'ORANGE',
      easeFactor: 2.5,
      reviewCount: 3,
      now: NOW,
    });
    expect(out.newReviewCount).toBe(0);
    expect(out.intervalDays).toBe(1);
  });

  it('advances a PURPLE review with EF unchanged', () => {
    const out = scheduleCard({
      taskCardId: 't5',
      currentBin: 'PURPLE',
      easeFactor: 2.5,
      reviewCount: 2,
      now: NOW,
    });
    expect(out.newReviewCount).toBe(3);
    expect(out.newEaseFactor).toBeCloseTo(2.5, 10);
    expect(out.intervalDays).toBe(15);
    expect(out.newDueDate).toEqual(day('2026-06-21T00:00:00.000Z'));
  });
});

// ───────────────────────── batch ─────────────────────────

describe('scheduleBatch', () => {
  it('preserves order and ids', () => {
    const out = scheduleBatch(
      [
        { id: 'a', currentBin: 'GREEN', easeFactor: 2.5, reviewCount: 0 },
        { id: 'b', currentBin: 'PINK', easeFactor: 2.5, reviewCount: 4 },
      ],
      NOW,
    );
    expect(out.map((u) => u.taskCardId)).toEqual(['a', 'b']);
    expect(out[1].newReviewCount).toBe(0); // PINK reset
  });

  it('applies defaults when ease factor and review count are missing', () => {
    const out = scheduleBatch([{ id: 'x', currentBin: 'GREEN' }], NOW);
    expect(out[0].newReviewCount).toBe(1);
    expect(out[0].newEaseFactor).toBeCloseTo(2.6, 10);
  });
});
