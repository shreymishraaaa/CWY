/**
 * SM-2 spaced-repetition scheduling — pure functions, no I/O.
 *
 * This is now the ONE implementation. The old codebase had two: a Python copy in
 * the AI service (with the only test coverage) and a hand-written TypeScript
 * mirror in the Node API's `lib/aiClient.ts` used by the dashboard's review and
 * reattempt endpoints. Two copies of a scheduling algorithm, one of them
 * untested, is exactly the sort of thing that drifts silently.
 *
 * Algorithm (per the CWY spec):
 *
 *   interval(1)   = 1 day
 *   interval(2)   = 6 days
 *   interval(n>2) = round(interval(n-1) * easeFactor)
 *
 *   easeFactor' = easeFactor + (0.1 - (5-q) * (0.08 + (5-q) * 0.02))
 *   easeFactor is floored at MIN_EASE (1.3).
 *
 *   Bin → quality q: GREEN=5, PURPLE=4, BLUE=3, ORANGE=2, PINK=0
 *   q < 3 is a failed recall: the repetition count resets and the next review is
 *   tomorrow — but the ease factor is still lowered.
 *
 * Two details that are easy to get wrong and are pinned by the tests:
 *   - The interval is computed from the NEW ease factor, not the old one.
 *   - `computeInterval` recompounds from 6 on every call rather than storing the
 *     previous interval, so a changed ease factor retroactively reshapes the
 *     ladder. That is the original behavior and is preserved deliberately.
 */

import type { BinColor } from '@cwy/config';

export const MIN_EASE = 1.3;
export const INITIAL_EASE = 2.5;
/** q < 3 counts as a failed recall. */
export const PASS_THRESHOLD = 3;

/** Bin → SM-2 quality score. */
export const BIN_QUALITY: Record<BinColor, number> = {
  GREEN: 5,
  PURPLE: 4,
  BLUE: 3,
  ORANGE: 2,
  PINK: 0,
};

export interface SM2Result {
  taskCardId: string;
  newDueDate: Date;
  newEaseFactor: number;
  newReviewCount: number;
  intervalDays: number;
}

export interface SM2Card {
  id: string;
  currentBin: BinColor;
  easeFactor?: number;
  reviewCount?: number;
}

const DAY_MS = 86_400_000;

/** Map a CWY bin to an SM-2 quality score (0–5). */
export function qualityFromBin(binColor: string): number {
  const quality = BIN_QUALITY[binColor as BinColor];
  if (quality === undefined) throw new Error(`Unknown bin color: ${binColor}`);
  return quality;
}

/** Apply the SM-2 ease-factor update, floored at MIN_EASE. */
export function updateEaseFactor(easeFactor: number, quality: number): number {
  const delta = 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02);
  return Math.max(MIN_EASE, easeFactor + delta);
}

/**
 * Interval in days for the given (post-increment) review count.
 *
 * `reviewCount <= 1` → 1 day, `== 2` → 6 days, otherwise compounded by the
 * ease factor.
 */
export function computeInterval(reviewCount: number, easeFactor: number): number {
  if (reviewCount <= 1) return 1;
  if (reviewCount === 2) return 6;
  let interval = 6;
  for (let n = 3; n <= reviewCount; n += 1) {
    interval = Math.round(interval * easeFactor);
  }
  return interval;
}

/**
 * Compute the next schedule for a single task card.
 *
 * `now` is injectable so tests are deterministic.
 */
export function scheduleCard({
  taskCardId,
  currentBin,
  easeFactor,
  reviewCount,
  now = new Date(),
}: {
  taskCardId: string;
  currentBin: BinColor;
  easeFactor: number;
  reviewCount: number;
  now?: Date;
}): SM2Result {
  const quality = qualityFromBin(currentBin);
  const newEaseFactor = updateEaseFactor(easeFactor, quality);

  let newReviewCount: number;
  let intervalDays: number;
  if (quality < PASS_THRESHOLD) {
    // Failed recall: reset the repetition streak, review again tomorrow. The
    // ease factor has already been lowered above and that reduction stands.
    newReviewCount = 0;
    intervalDays = 1;
  } else {
    newReviewCount = reviewCount + 1;
    intervalDays = computeInterval(newReviewCount, newEaseFactor);
  }

  return {
    taskCardId,
    newDueDate: new Date(now.getTime() + intervalDays * DAY_MS),
    newEaseFactor,
    newReviewCount,
    intervalDays,
  };
}

/** Schedule a batch of task cards against a single shared `now`. */
export function scheduleBatch(cards: SM2Card[], now: Date = new Date()): SM2Result[] {
  return cards.map((card) =>
    scheduleCard({
      taskCardId: card.id,
      currentBin: card.currentBin,
      easeFactor: card.easeFactor ?? INITIAL_EASE,
      reviewCount: card.reviewCount ?? 0,
      now,
    }),
  );
}
