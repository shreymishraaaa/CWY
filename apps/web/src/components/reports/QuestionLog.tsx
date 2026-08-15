// (9) Tab 5 — Question log: per-question time-allotted-vs-taken table, plus
// quick "how you got there" stats. Same question-wise report the Question
// view and Marks summary tabs already fetch — no new endpoint.
import { BIN_FILL, BIN_LABEL, BIN_VAR_KEY } from '@/lib/bins';
import type { QuestionWiseRow } from '@/types';
import { ReportHeaderBar } from '@/components/reports/ReportHeaderBar';
import { ReportSkeleton } from '@/components/reports/ReportSkeleton';
import { useQuestionWiseReport } from '@/components/reports/MasteryDistribution';

function fmt(s: number): string {
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m ? `${m}m ${r}s` : `${r}s`;
}

function resultLabel(r: QuestionWiseRow): string {
  if (r.marksEarned === 0) return 'Missed';
  if (r.marksEarned < r.maxMarks) return 'Partial credit';
  return r.overTime ? 'Correct · slow' : 'Correct · fast';
}

export function QuestionLog({ spId }: { spId: string }) {
  const { data, isLoading, isError } = useQuestionWiseReport(spId);
  if (isLoading) return <ReportSkeleton variant="table" />;
  if (isError || !data) return <p className="p-6 text-center" style={{ color: 'var(--ink-3)' }}>Couldn't load this report.</p>;

  const rows = data.rows;
  const n = rows.length || 1;
  const fastCorrect = rows.filter((r) => r.marksEarned === r.maxMarks && !r.overTime).length;
  const slowCorrect = rows.filter((r) => r.marksEarned === r.maxMarks && r.overTime).length;
  const avgTaken = Math.round(rows.reduce((s, r) => s + r.secondsTaken, 0) / n);

  const stats = [
    { label: 'Correct & fast', value: `${Math.round((fastCorrect / n) * 100)}%`, color: 'var(--green-text)', tint: 'var(--green-bg)' },
    { label: 'Correct but slow', value: `${Math.round((slowCorrect / n) * 100)}%`, color: 'var(--purple-text)', tint: 'var(--purple-bg)' },
    { label: 'Average time taken', value: fmt(avgTaken), color: 'var(--blue-text)', tint: 'var(--blue-bg)' },
  ];

  return (
    <div>
      <ReportHeaderBar header={data.header} />

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {stats.map((s) => (
          <div key={s.label} className="rounded-2xl p-4" style={{ background: s.tint }}>
            <div className="text-2xl font-extrabold" style={{ color: s.color }} data-numeric="">{s.value}</div>
            <div className="mt-0.5 text-xs font-bold" style={{ color: 'var(--text-body)' }}>{s.label}</div>
          </div>
        ))}
      </div>

      <div className="overflow-x-auto rounded-2xl" style={{ background: 'var(--surface-card)', border: '1px solid var(--border-default)' }}>
        <div className="grid min-w-[560px] grid-cols-[140px_60px_1fr_1fr_140px] gap-3 px-4 py-2.5 text-[11px] font-bold uppercase tracking-wide"
          style={{ color: 'var(--ink-3)', borderBottom: '1px solid var(--border-default)' }}>
          <span>Mastery</span><span>Q no</span><span>Time allotted</span><span>Time taken</span><span>Result</span>
        </div>
        {rows.map((r, i) => (
          <div
            key={r.questionId}
            className="grid min-w-[560px] grid-cols-[140px_60px_1fr_1fr_140px] items-center gap-3 px-4 py-2.5"
            style={i > 0 ? { borderTop: '1px solid var(--border-default)' } : undefined}
          >
            <span className="inline-flex items-center gap-2 text-[12.5px] font-bold" style={{ color: `var(--${BIN_VAR_KEY[r.finalBin]}-text)` }}>
              <span className="h-2.5 w-2.5 flex-none rounded-[3px]" style={{ background: BIN_FILL[r.finalBin] }} />
              {BIN_LABEL[r.finalBin]}
            </span>
            <span className="text-sm font-extrabold" style={{ color: 'var(--brand-forest)' }}>Q{r.qNumber}</span>
            <span className="text-[13px] font-semibold" style={{ color: 'var(--ink-2)' }}>{fmt(r.allocatedSeconds)}</span>
            <span className="text-[13px] font-bold" style={{ color: r.overTime ? 'var(--orange-text)' : 'var(--green-text)' }}>
              {fmt(r.secondsTaken)}
            </span>
            <span className="text-[13px] font-semibold" style={{ color: 'var(--text-body)' }}>{resultLabel(r)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
