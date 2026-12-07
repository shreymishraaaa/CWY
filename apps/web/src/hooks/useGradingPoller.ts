import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { JobStatus } from '@cwy/config/contracts';
import { apiGet } from '@/lib/api';

const FAST_INTERVAL_MS = 2_000;
const FAST_WINDOW_MS = 30_000;
const SLOW_INTERVAL_MS = 5_000;
const DEADLINE_MS = 240_000;

export interface GradingPollerState {
  data: JobStatus | undefined;
  timedOut: boolean;
}

export function useGradingPoller(jobId: string | null): GradingPollerState {
  const startedAt = useRef(0);
  const timedJobId = useRef<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);

  if (jobId !== timedJobId.current) {
    timedJobId.current = jobId;
    startedAt.current = jobId ? Date.now() : 0;
  }

  const query = useQuery({
    queryKey: ['job', jobId],
    enabled: Boolean(jobId),
    refetchInterval: (q) => {
      const state = q.state.data?.state;
      if (state === 'completed' || state === 'failed') return false;
      const elapsed = Date.now() - startedAt.current;
      if (elapsed >= DEADLINE_MS) return false;
      return elapsed >= FAST_WINDOW_MS ? SLOW_INTERVAL_MS : FAST_INTERVAL_MS;
    },
    queryFn: () => apiGet<JobStatus>(`/jobs/${jobId}`),
  });

  const state = query.data?.state;
  const settled = state === 'completed' || state === 'failed';

  useEffect(() => {
    if (!jobId || settled) {
      setTimedOut(false);
      return;
    }
    const remaining = Math.max(0, startedAt.current + DEADLINE_MS - Date.now());
    const id = window.setTimeout(() => setTimedOut(true), remaining);
    return () => window.clearTimeout(id);
  }, [jobId, settled]);

  return { data: query.data, timedOut };
}
