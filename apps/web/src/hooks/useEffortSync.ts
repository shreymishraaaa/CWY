import { useEffect } from 'react';
import { apiPatch } from '@/lib/api';
import { useExamStore } from '@/store/examStore';

export function useEffortSync(spId: string | null): void {
  useEffect(() => {
    if (!spId) return;
    const interval = window.setInterval(() => {
      const { effortTracking, elapsedSeconds } = useExamStore.getState();
      // eslint-disable-next-line no-restricted-syntax
      void apiPatch(`/student-papers/${spId}/time`, {
        totalTimeOnTask: elapsedSeconds,
        hintTimeSeconds: effortTracking.hintSeconds,
        videoTimeSeconds: effortTracking.videoSeconds,
        theoryTimeSeconds: effortTracking.theorySeconds,
      }).catch(() => {});
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [spId]);
}
