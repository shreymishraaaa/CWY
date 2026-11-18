/**
 * The countdown a student meets on their report when they were moved to
 * another class during the test they just finished.
 *
 * The move waited for the test (`ClassMoveHold`); submitting started a
 * two-minute countdown, and this shows it. The student can read their report
 * meanwhile — once the move is done, the old class's papers belong to its
 * teachers and this report is no longer theirs to open. The server owns the
 * clock: it applies the move at `effectiveAt` whether or not this screen is
 * open, and the request this makes when the countdown ends applies it if
 * nothing else has yet.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import type { ClassMoveStatusDTO } from '@cwy/config/contracts';
import { apiGet } from '@/lib/api';
import { tenantPath } from '@/lib/tenant';
import { Button } from '@/components/ds';
import { fontPx } from '@/lib/fontSize';

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export function ClassMoveNotice() {
  const move = useQuery({
    queryKey: ['class-move'],
    queryFn: () => apiGet<ClassMoveStatusDTO>('/me/class-move'),
    refetchOnWindowFocus: false,
    // Asked again the moment the countdown ends — that request is what moves
    // them, if the server's own timer has not already.
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data?.status !== 'counting') return false;
      return Math.max(1_000, Date.parse(data.effectiveAt) - Date.now() + 500);
    },
  });
  const data = move.data;
  const [now, setNow] = useState(() => Date.now());
  const [readingReport, setReadingReport] = useState(false);

  const deadline = data?.status === 'counting' ? Date.parse(data.effectiveAt) : null;
  // The visible clock only — no request is made from here.
  useEffect(() => {
    if (deadline === null) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(tick);
  }, [deadline]);

  if (!data || (data.status !== 'counting' && data.status !== 'applied')) return null;
  const remaining = deadline === null ? 0 : Math.max(0, Math.ceil((deadline - now) / 1000));

  // Minimised while they read the report: a strip at the top, still counting.
  if (data.status === 'counting' && readingReport) {
    return (
      <div
        role="status"
        className="sticky top-2 z-30 flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5"
        style={{ background: 'var(--slab)', color: 'var(--text-on-forest)' }}
      >
        <span className="text-sm font-semibold">
          Moving to {data.classroomName} in{' '}
          <span data-numeric="" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {clock(remaining)}
          </span>
        </span>
        <button
          type="button"
          className="text-xs font-semibold underline"
          onClick={() => setReadingReport(false)}
        >
          Details
        </button>
      </div>
    );
  }

  const applied = data.status === 'applied' || remaining === 0;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="class-move-title"
        className="w-full max-w-md rounded-2xl bg-card p-6 shadow-pop"
      >
        <p className="text-fs-11 font-bold uppercase tracking-[0.08em] text-ink-soft">
          {applied ? 'New class' : 'Class change'}
        </p>
        <h2 id="class-move-title" className="mt-1 text-xl font-bold text-forest">
          {applied
            ? `You are now in ${data.classroomName}`
            : `You have been moved to ${data.classroomName}`}
        </h2>
        {applied ? (
          <p className="mt-2 text-sm text-ink-soft">
            Your new class is ready, with its own papers. This report stays with your old class’s
            teachers.
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm text-ink-soft">
              Your school moved you while you were taking this test, so the move waited for you to
              finish. You can read this report until the timer ends — then your new class starts.
            </p>
            <p
              aria-live="polite"
              className="mt-5 text-center font-bold text-forest"
              style={{ fontSize: fontPx(44), fontVariantNumeric: 'tabular-nums' }}
            >
              {clock(remaining)}
            </p>
          </>
        )}
        <div className="mt-6 flex flex-wrap gap-2">
          {applied ? (
            <Button autoFocus onClick={() => window.location.assign(tenantPath('/today'))}>
              Go to my new class
            </Button>
          ) : (
            <Button autoFocus onClick={() => setReadingReport(true)}>
              Read my report
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
