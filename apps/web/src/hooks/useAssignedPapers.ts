import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { useClaims } from '@/hooks/useSession';
import { pendingPapers, unstartedPapers } from '@/lib/teacherPapers';
import type { TeacherPaperSummaryDTO } from '@/types';

const ASSIGNED_REFRESH_MS = 60_000;

export function useAssignedPapers() {
  const claims = useClaims();
  const board = claims?.board ?? null;
  const grade = claims?.grade ?? null;

  const query = useQuery({
    queryKey: ['papers', 'teacher', board, grade],
    enabled: Boolean(board && grade),
    refetchInterval: ASSIGNED_REFRESH_MS,
    queryFn: () =>
      apiGet<TeacherPaperSummaryDTO[]>(`/papers?board=${board}&grade=${grade}&source=teacher`),
  });

  const papers = useMemo(() => query.data ?? [], [query.data]);
  const unstarted = useMemo(() => unstartedPapers(papers), [papers]);
  const pending = useMemo(() => pendingPapers(papers), [papers]);

  return { ...query, papers, unstarted, pending };
}
