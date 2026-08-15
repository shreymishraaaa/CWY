/**
 * Bounded polling of an AI grading job.
 *
 * SSE is the primary channel; this is the fallback for a client that cannot hold
 * a stream. It reads the same authoritative status from the `Job` table, so the
 * two paths cannot disagree.
 */
import { useQuery } from '@tanstack/react-query';
import type { JobStatus } from '@cwy/config/contracts';
import { apiGet } from '@/lib/api';

export function useGradingPoller(jobId: string | null) {
  return useQuery({
    queryKey: ['job', jobId],
    enabled: Boolean(jobId),
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      return state === 'completed' || state === 'failed' ? false : 2000;
    },
    queryFn: () => apiGet<JobStatus>(`/jobs/${jobId}`),
  });
}
