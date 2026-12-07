import { prisma } from '@cwy/db';
import { istDayKey, istDayNumber } from '@cwy/config';

export const DAILY_GOAL = 100;
export const MAX_DAILY_XP = 500;
export const HISTORY_CAP = 28;

export const DEFAULT_FREEZE = 2;
export const MAX_FREEZE = 3;
export const MAX_COVER = 2;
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

export async function getGardenState(tenantId: string, studentId: string): Promise<GardenDTO> {
  const row = await prisma.gardenState.findUnique({
    where: { tenantId_studentId: { tenantId, studentId } },
  });
  return toGardenDTO(row);
}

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
