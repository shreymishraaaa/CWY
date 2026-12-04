import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import type { TeacherYearsDTO } from '@/types';

const STORAGE_KEY = 'cwy-teacher-year';

function readStored(): string | null {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

let picked: string | null = typeof window === 'undefined' ? null : readStored();
const listeners = new Set<() => void>();

function setPicked(yearId: string | null) {
  picked = yearId;
  try {
    if (yearId) window.sessionStorage.setItem(STORAGE_KEY, yearId);
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {}
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export interface TeacherYearState {
  years: TeacherYearsDTO | undefined;
  year: { id: string; label: string; current: boolean } | null;
  readOnly: boolean;
  yearParam: string;
  setYear: (yearId: string) => void;
}

export function useTeacherYear(): TeacherYearState {
  const pickedId = useSyncExternalStore(
    subscribe,
    () => picked,
    () => null,
  );
  const yearsQuery = useQuery({
    queryKey: ['teacher-years'],
    queryFn: () => apiGet<TeacherYearsDTO>('/teacher/years'),
    staleTime: 60_000,
  });
  const years = yearsQuery.data;
  const year = years
    ? (years.years.find((y) => y.id === pickedId) ?? years.years.find((y) => y.current) ?? null)
    : null;
  const readOnly = Boolean(year && !year.current);
  return {
    years,
    year,
    readOnly,
    yearParam: readOnly && year ? `year=${encodeURIComponent(year.id)}` : '',
    setYear: (yearId) =>
      setPicked(years?.years.find((y) => y.id === yearId)?.current ? null : yearId),
  };
}

export function withYear(path: string, yearParam: string): string {
  if (!yearParam) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${yearParam}`;
}
