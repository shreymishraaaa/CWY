import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPost } from '@/lib/api';
import { studentId } from '@/hooks/useTaskCards';

export interface GardenState {
  streak: number;
  longestStreak: number;
  lastActive: string | null;
  todayXP: number;
  history: string[];
}

export const DAILY_GOAL = 100;

const EMPTY: GardenState = {
  streak: 0,
  longestStreak: 0,
  lastActive: null,
  todayXP: 0,
  history: [],
};

const key = (): string => `cwy_garden_${studentId() || 'anon'}`;
const dayKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function writeMirror(s: GardenState): void {
  try {
    localStorage.setItem(key(), JSON.stringify(s));
  } catch {}
}

export function readGarden(): GardenState {
  try {
    const raw = localStorage.getItem(key());
    if (!raw) return EMPTY;
    return { ...EMPTY, ...(JSON.parse(raw) as Partial<GardenState>) };
  } catch {
    return EMPTY;
  }
}

interface GardenApiDTO extends GardenState {
  dailyGoal: number;
}

export async function fetchGarden(): Promise<GardenState> {
  const dto = await apiGet<GardenApiDTO>('/garden');
  const state: GardenState = {
    streak: dto.streak,
    longestStreak: dto.longestStreak,
    lastActive: dto.lastActive,
    todayXP: dto.todayXP,
    history: dto.history ?? [],
  };
  writeMirror(state);
  return state;
}

export function recordWatering(xp: number): GardenState {
  const prev = readGarden();
  const today = dayKey(new Date());
  const yesterday = dayKey(new Date(Date.now() - 864e5));

  let streak = prev.streak;
  let todayXP = prev.todayXP;
  if (prev.lastActive === today) {
    todayXP += xp;
  } else {
    streak = prev.lastActive === yesterday ? prev.streak + 1 : 1;
    todayXP = xp;
  }
  streak = Math.max(streak, 1);
  const history = prev.history.includes(today) ? prev.history : [...prev.history, today].slice(-28);
  const optimistic: GardenState = {
    streak,
    longestStreak: Math.max(prev.longestStreak, streak),
    lastActive: today,
    todayXP,
    history,
  };
  writeMirror(optimistic);

  void apiPost<GardenApiDTO>('/garden/water', { xp })
    .then((dto) =>
      writeMirror({
        streak: dto.streak,
        longestStreak: dto.longestStreak,
        lastActive: dto.lastActive,
        todayXP: dto.todayXP,
        history: dto.history ?? [],
      }),
    )
    .catch(() => {});

  return optimistic;
}

export function weekActivity(state: GardenState): boolean[] {
  const set = new Set(state.history);
  if (state.lastActive) set.add(state.lastActive);
  const now = new Date();
  const monday = new Date(now);
  const dow = (now.getDay() + 6) % 7;
  monday.setDate(now.getDate() - dow);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return set.has(dayKey(d));
  });
}

export function useGarden(): { state: GardenState; water: (xp: number) => void } {
  const [state, setState] = useState<GardenState>(() => readGarden());
  useEffect(() => {
    fetchGarden()
      .then(setState)
      .catch(() => {});
  }, []);
  const water = useCallback((xp: number) => setState(recordWatering(xp)), []);
  return { state, water };
}
