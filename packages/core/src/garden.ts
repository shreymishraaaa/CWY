/**
 * Daily Garden — the streak and daily "watering" XP loop.
 *
 * Extracted from the old `src/routes/garden.ts`, where the whole streak rule set
 * lived inline in a route handler and had no tests. The arithmetic below is the
 * part worth protecting: streak freezes, the 7-day milestone award, and the
 * server-enforced XP ceiling are all easy to get subtly wrong, and getting them
 * wrong either hands out free streaks or destroys a real one.
 *
 * Day boundaries are computed in IST so a student's "today" matches their local
 * day regardless of server timezone.
 */

import { prisma } from '@cwy/db';
import { istDayKey, istDayNumber } from '@cwy/config';

/** XP that counts as a completed day. */
export const DAILY_GOAL = 100;
/** Hard ceiling on accumulated daily XP, so repeated calls cannot inflate it. */
export const MAX_DAILY_XP = 500;
/** How many day-keys of history to retain. */
export const HISTORY_CAP = 28;

/** New students start with two freezes. */
export const DEFAULT_FREEZE = 2;
/** Ceiling on banked freezes. */
export const MAX_FREEZE = 3;
/** A single return can auto-cover at most this many missed days. */
export const MAX_COVER = 2;
/** Earn +1 freeze each time the streak crosses a multiple of this. */
export const FREEZE_MILESTONE = 7;

export interface GardenRow {
  streak: number;
  longestStreak: number;
  lastActive: Date | null;
  todayXP: number;
  activeDays: string[];
  freezeCredits?: number;
  freezeUsedOn?: string[];
}

export interface GardenDTO {
  streak: number;
  longestStreak: number;
  lastActive: string | null;
  todayXP: number;
  history: string[];
  dailyGoal: number;
  freezeCredits: number;
  frozenDays: string[];
}

export function toGardenDTO(row: GardenRow | null): GardenDTO {
  return {
    streak: row?.streak ?? 0,
    longestStreak: row?.longestStreak ?? 0,
    lastActive: row?.lastActive ? istDayKey(row.lastActive) : null,
    todayXP: row?.todayXP ?? 0,
    history: row?.activeDays ?? [],
    dailyGoal: DAILY_GOAL,
    freezeCredits: row?.freezeCredits ?? DEFAULT_FREEZE,
    frozenDays: row?.freezeUsedOn ?? [],
  };
}

export interface WateringOutcome {
  streak: number;
  longestStreak: number;
  todayXP: number;
  activeDays: string[];
  freezeCredits: number;
  freezeUsedOn: string[];
}

/**
 * Pure: given the previous garden row and an XP award, compute the new state.
 *
 * The gap cases, in order:
 * - No prior activity → streak starts at 1.
 * - Same IST day (`gap <= 0`) → water more, streak unchanged.
 * - Consecutive day (`gap === 1`) → streak advances.
 * - A real gap → auto-cover up to `MAX_COVER` missed days from banked freezes so
 *   a long streak survives an off-day; otherwise the streak resets to 1.
 */
export function applyWatering(
  prev: GardenRow | null,
  xp: number,
  now: Date = new Date(),
): WateringOutcome {
  const today = istDayKey(now);
  const nowMs = now.getTime();
  const prevMs = prev?.lastActive?.getTime() ?? null;

  let streak: number;
  let todayXP: number;
  let freezeCredits = prev?.freezeCredits ?? DEFAULT_FREEZE;
  let freezeUsedOn = prev?.freezeUsedOn ?? [];

  if (prevMs === null) {
    streak = 1;
    todayXP = xp;
  } else {
    const gap = istDayNumber(now) - istDayNumber(new Date(prevMs));
    if (gap <= 0) {
      streak = prev!.streak;
      todayXP = prev!.todayXP + xp;
    } else if (gap === 1) {
      streak = prev!.streak + 1;
      todayXP = xp;
    } else {
      const missed = gap - 1;
      if (missed <= MAX_COVER && freezeCredits >= missed) {
        streak = prev!.streak + 1;
        freezeCredits -= missed;
        const covered: string[] = [];
        for (let d = 1; d <= missed; d += 1) {
          covered.push(istDayKey(new Date(nowMs - d * 864e5)));
        }
        freezeUsedOn = [...freezeUsedOn, ...covered].slice(-HISTORY_CAP);
      } else {
        streak = 1;
      }
      todayXP = xp;
    }
  }

  streak = Math.max(1, streak);
  todayXP = Math.min(todayXP, MAX_DAILY_XP);

  // Earn a freeze each time the streak NEWLY crosses a milestone. The
  // `streak > prevStreak` guard is what stops repeated same-day watering at a
  // multiple of 7 from minting a freeze on every call.
  const prevStreak = prev?.streak ?? 0;
  if (streak > prevStreak && streak % FREEZE_MILESTONE === 0) {
    freezeCredits = Math.min(MAX_FREEZE, freezeCredits + 1);
  }

  const longestStreak = Math.max(prev?.longestStreak ?? 0, streak);
  const activeDays = (prev?.activeDays ?? []).includes(today)
    ? prev!.activeDays
    : [...(prev?.activeDays ?? []), today].slice(-HISTORY_CAP);

  return { streak, longestStreak, todayXP, activeDays, freezeCredits, freezeUsedOn };
}

/**
 * Read the student's garden state for one workspace.
 *
 * A streak is earned inside a workspace and does not travel: a student who
 * studies daily at school has not thereby watered their personal B2C garden.
 * Keying on studentId alone would have merged the two into whichever was
 * written last.
 */
export async function getGardenState(tenantId: string, studentId: string): Promise<GardenDTO> {
  const row = await prisma.gardenState.findUnique({
    where: { tenantId_studentId: { tenantId, studentId } },
  });
  return toGardenDTO(row);
}

/** Record a completed set: advance the streak and add XP. */
export async function waterGarden(
  tenantId: string,
  studentId: string,
  xp: number,
  now: Date = new Date(),
): Promise<GardenDTO> {
  const prev = await prisma.gardenState.findUnique({
    where: { tenantId_studentId: { tenantId, studentId } },
  });
  const next = applyWatering(prev, xp, now);

  const row = await prisma.gardenState.upsert({
    where: { tenantId_studentId: { tenantId, studentId } },
    update: { ...next, lastActive: now },
    create: { tenantId, studentId, ...next, lastActive: now },
  });
  return toGardenDTO(row);
}
