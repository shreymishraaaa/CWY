import { useQuery } from '@tanstack/react-query';
import type { CurriculumLevelsDTO } from '@cwy/config/contracts';
import { apiGet } from '@/lib/api';

export const CURRICULUM_LEVELS_KEY = ['curriculum-levels'] as const;

export function useCurriculumLevels(enabled = true) {
  return useQuery({
    queryKey: CURRICULUM_LEVELS_KEY,
    queryFn: () => apiGet<CurriculumLevelsDTO>('/curriculum/levels'),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function levelLabel(
  levels: CurriculumLevelsDTO | undefined,
  kind: 'boards' | 'grades',
  code: string,
): string {
  return levels?.[kind].find((l) => l.code === code)?.label ?? code;
}
