// "How you knew them" — a clickable pie of the 5 mastery sacks, derived from
// the same question-wise report QuestionWiseTable already fetches (shares its
// React Query cache, so this is free when both are on screen). Clicking a
// slice or legend row opens the BucketDrillDown for that sack.
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import type { BinColor, QuestionWiseReport } from '@/types';
import { BIN_FILL, BIN_LABEL, BIN_NOTE, BIN_ORDER, BIN_VAR_KEY } from '@/lib/bins';

export function useQuestionWiseReport(spId: string) {
  return useQuery({
    queryKey: ['report', spId, 'question-wise'],
    queryFn: () => apiGet<QuestionWiseReport>(`/reports/${spId}/question-wise`),
  });
}

function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const pt = (a: number): [number, number] => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x1, y1] = pt(a0);
  const [x2, y2] = pt(a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
}

export function MasteryDistribution({ spId, onSelectBin }: { spId: string; onSelectBin: (bin: BinColor) => void }) {
  const { data, isLoading } = useQuestionWiseReport(spId);

  const counts = useMemo(() => {
    const c: Record<BinColor, number> = { GREEN: 0, PURPLE: 0, BLUE: 0, ORANGE: 0, PINK: 0 };
    for (const r of data?.rows ?? []) c[r.finalBin]++;
    return c;
  }, [data]);
  const total = BIN_ORDER.reduce((s, b) => s + counts[b], 0);

  if (isLoading) {
    return <div className="h-48 animate-pulse rounded-2xl" style={{ background: 'var(--surface-sunk)' }} />;
  }
  if (total === 0) {
    return <p className="text-sm" style={{ color: 'var(--ink-3)' }}>No question data for this attempt yet.</p>;
  }

  let angle = -Math.PI / 2;
  const slices = BIN_ORDER.filter((b) => counts[b] > 0).map((b) => {
    const sweep = (counts[b] / total) * Math.PI * 2;
    const a0 = angle;
    const a1 = angle + sweep;
    angle = a1;
    return { bin: b, d: arcPath(100, 100, 92, a0, a1) };
  });

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <svg viewBox="0 0 200 200" width={180} height={180} className="flex-none">
        {slices.map((s) => (
          <path
            key={s.bin}
            d={s.d}
            fill={BIN_FILL[s.bin]}
            stroke="#fff"
            strokeWidth={2.5}
            onClick={() => onSelectBin(s.bin)}
            style={{ cursor: 'pointer' }}
          />
        ))}
        <circle cx={100} cy={100} r={54} fill="var(--surface-card)" />
        <text x={100} y={96} textAnchor="middle" style={{ font: '800 28px var(--font-sans)', fill: 'var(--text-strong)' }}>
          {total}
        </text>
        <text x={100} y={114} textAnchor="middle" style={{ font: '700 10px var(--font-sans)', letterSpacing: '.05em', fill: 'var(--ink-3)' }}>
          QUESTIONS
        </text>
      </svg>
      <div className="flex w-full flex-1 flex-col gap-1">
        {BIN_ORDER.filter((b) => counts[b] > 0).map((b) => (
          <button
            key={b}
            onClick={() => onSelectBin(b)}
            className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-paper-sunk"
          >
            <span className="h-2.5 w-2.5 flex-none rounded-[3px]" style={{ background: BIN_FILL[b] }} />
            <span className="flex-1 text-[13px] font-bold" style={{ color: 'var(--text-body)' }}>
              {BIN_LABEL[b]}
            </span>
            <span className="hidden text-[11.5px] font-medium sm:inline" style={{ color: 'var(--ink-3)' }}>
              {BIN_NOTE[b]}
            </span>
            <span className="w-6 text-right text-[13px] font-extrabold" style={{ color: `var(--${BIN_VAR_KEY[b]}-text)` }}>
              {counts[b]}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
