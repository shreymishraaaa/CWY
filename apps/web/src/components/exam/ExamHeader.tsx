// Sticky exam header: progress + time + the board/grade the student works in.
import { useEffect, useMemo } from 'react';
import { boardGradeLabel, decodeClaims } from '@/lib/auth';
import { readGarden } from '@/hooks/useGarden';
import { Icon } from '@/components/garden';
import type { TimerMode } from '@/types';

interface ExamHeaderProps {
  total: number;
  attempted: number;
  submitted: number;
  elapsedSeconds: number;
  totalSeconds: number;
  timerMode: TimerMode;
  /** Fired once in ENFORCED mode when elapsed reaches totalSeconds. */
  onTimeUp?: () => void;
}

function fmt(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

export function ExamHeader({
  total,
  attempted,
  submitted,
  elapsedSeconds,
  totalSeconds,
  timerMode,
  onTimeUp,
}: ExamHeaderProps) {
  const label = useMemo(() => boardGradeLabel(decodeClaims()), []);
  const streak = useMemo(() => readGarden().streak, []);
  const remaining = Math.max(0, total - attempted);
  const progressPct = total > 0 ? Math.min(100, Math.round((attempted / total) * 100)) : 0;
  const timePct = totalSeconds > 0 ? Math.min(100, (elapsedSeconds / totalSeconds) * 100) : 0;
  const timeWarning = timePct >= 80;

  // ENFORCED auto-submit.
  useEffect(() => {
    if (timerMode === 'ENFORCED' && totalSeconds > 0 && elapsedSeconds >= totalSeconds) {
      onTimeUp?.();
    }
  }, [timerMode, elapsedSeconds, totalSeconds, onTimeUp]);

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-3xl flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:gap-4">
        {/* Left: counts + board/grade */}
        <div className="flex min-w-0 items-center justify-between gap-3 sm:w-44 sm:flex-col sm:items-start sm:justify-center">
          <div className="text-sm font-semibold text-slate-900">
            {attempted} / {total} attempted
            <span className="ml-2 font-normal text-slate-500">{remaining} remaining</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className="rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-semibold text-white"
              title="Your board and grade (set during onboarding)"
            >
              {label || '—'}
            </span>
            {streak > 0 && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold"
                style={{ background: 'var(--orange-bg)', color: '#BA5A17' }}
                title="Finish today's set to keep your streak"
              >
                <Icon name="flame" size={12} /> streak safe
              </span>
            )}
          </div>
        </div>

        {/* Centre: completion progress */}
        <div className="flex-1">
          <div className="mb-1 flex justify-between text-[11px] text-slate-500">
            <span>Progress</span>
            <span>{progressPct}%</span>
          </div>
          <div
            className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Paper completion"
          >
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{ width: `${progressPct}%`, backgroundColor: 'var(--bin-green)' }}
            />
          </div>
          {submitted > 0 && (
            <div className="mt-0.5 text-[11px] text-slate-400">{submitted} graded</div>
          )}
        </div>

        {/* Right: time bar */}
        <div className="sm:w-44">
          <div className="mb-1 flex justify-between text-[11px] text-slate-500">
            <span>{timerMode === 'ENFORCED' ? 'Time (enforced)' : 'Time'}</span>
            <span style={timeWarning ? { fontWeight: 700, color: 'var(--danger)' } : undefined}>
              {fmt(elapsedSeconds)} / {fmt(totalSeconds)}
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{
                width: `${timePct}%`,
                backgroundColor: timeWarning ? 'var(--danger)' : 'var(--progress-time)',
              }}
            />
          </div>
        </div>
      </div>
    </header>
  );
}
