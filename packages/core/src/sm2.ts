import type { BinColor } from '@cwy/config';

export const MIN_EASE = 1.3;
export const INITIAL_EASE = 2.5;
export const PASS_THRESHOLD = 3;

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

export function qualityFromBin(binColor: string): number {
  const quality = BIN_QUALITY[binColor as BinColor];
  if (quality === undefined) throw new Error(`Unknown bin color: ${binColor}`);
  return quality;
}

export function updateEaseFactor(easeFactor: number, quality: number): number {
  const delta = 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02);
  return Math.max(MIN_EASE, easeFactor + delta);
}

export function computeInterval(reviewCount: number, easeFactor: number): number {
  if (reviewCount <= 1) return 1;
  if (reviewCount === 2) return 6;
  let interval = 6;
  for (let n = 3; n <= reviewCount; n += 1) {
    interval = Math.round(interval * easeFactor);
  }
  return interval;
}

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
