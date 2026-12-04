import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { JobStatus, PaperFiguresResult } from '@cwy/config/contracts';
import { apiErrorMessage, apiGet, apiPost } from '@/lib/api';

type FigureJob = Omit<JobStatus, 'result'> & {
  result?: PaperFiguresResult | null;
  error?: string;
};

const POLL_MS = 2_500;
const GIVE_UP_MS = 8 * 60_000;

export function figuresMessage(result: PaperFiguresResult): string {
  if (result.error) return result.error;
  const rows = result.rows.map((index) => `Q${index}`).join(', ');
  const added = result.cut
    ? `Added ${result.cut} picture${result.cut === 1 ? '' : 's'} to ${rows}. Check each one, and crop it if it needs it.`
    : 'No pictures were found in this paper.';
  const left = result.left
    ? ` ${result.left} figure${result.left === 1 ? '' : 's'} could not be cut out — each question says which page to take it from.`
    : '';
  const note = result.note ? ` The other questions could not be searched: ${result.note}` : '';
  return added + left + note;
}

export function useFindPictures({
  endpoint,
  beforeStart,
  onDone,
}: {
  endpoint: string;
  beforeStart?: () => Promise<void>;
  onDone: (outcome: { message: string; failed: boolean }) => void;
}) {
  const [jobId, setJobId] = useState<string | null>(null);
  const [gaveUp, setGaveUp] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const finished = useRef<string | null>(null);

  const start = useMutation({
    mutationFn: async () => {
      await beforeStart?.();
      return apiPost<{ jobId: string }>(endpoint);
    },
    onSuccess: ({ jobId: id }) => {
      finished.current = null;
      setJobId(id);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setGaveUp(id), GIVE_UP_MS);
    },
    onError: (err: unknown) => onDone({ message: apiErrorMessage(err), failed: true }),
  });

  const poll = useQuery({
    queryKey: ['job', jobId],
    enabled: Boolean(jobId),
    queryFn: () => apiGet<FigureJob>(`/jobs/${jobId}`),
    refetchInterval: (q) => {
      const state = q.state.data?.state;
      return state === 'completed' || state === 'failed' ? false : POLL_MS;
    },
  });

  const state = poll.data?.state;
  const timedOut = jobId !== null && gaveUp === jobId;

  useEffect(() => {
    if (!jobId || finished.current === jobId) return;
    if (state === 'completed' || state === 'failed' || timedOut) {
      window.clearTimeout(timer.current);
    }
    if (state === 'completed') {
      finished.current = jobId;
      setJobId(null);
      const result = poll.data?.result;
      onDone(
        result
          ? { message: figuresMessage(result), failed: Boolean(result.error) }
          : { message: 'The search finished.', failed: false },
      );
    } else if (state === 'failed' || timedOut) {
      finished.current = jobId;
      setJobId(null);
      onDone({
        message: 'Finding pictures did not finish. Try again in a minute, or add them by hand.',
        failed: true,
      });
    }
  }, [jobId, state, timedOut, poll.data, onDone]);

  return {
    start: () => start.mutate(),
    running: start.isPending || Boolean(jobId),
  };
}

export function FindPicturesButton({
  running,
  disabled,
  onClick,
  className,
}: {
  running: boolean;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || running}
      className={className}
      title="Look through the uploaded PDF for each question's figures and picture options, and add them, cut out"
    >
      {running ? 'Finding pictures…' : 'Find pictures in the paper'}
    </button>
  );
}
