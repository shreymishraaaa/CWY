// (6) Tab 2 — Question-wise: responsive table (cards on mobile), bin sort or
// serial sort, row click opens the task card in a drawer.
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { BIN_FILL, BIN_LABEL } from '@/lib/bins';
import type { QuestionWiseReport, QuestionWiseRow } from '@/types';
import { ReportHeaderBar } from '@/components/reports/ReportHeaderBar';
import { ReportSkeleton } from '@/components/reports/ReportSkeleton';
import { HelplineDrawer } from '@/components/exam/HelplineDrawer';

function fmt(s: number): string {
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m ? `${m}m ${r}s` : `${r}s`;
}

export function QuestionWiseTable({ spId }: { spId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['report', spId, 'question-wise'],
    queryFn: () => apiGet<QuestionWiseReport>(`/reports/${spId}/question-wise`),
  });
  const [serial, setSerial] = useState(false);
  const [drawerRow, setDrawerRow] = useState<QuestionWiseRow | null>(null);

  const rows = useMemo(() => {
    if (!data) return [];
    // API returns best-bin-first; serial toggle re-sorts by Q number.
    return serial ? [...data.rows].sort((a, b) => a.qNumber - b.qNumber) : data.rows;
  }, [data, serial]);

  if (isLoading) return <ReportSkeleton variant="table" />;
  if (isError || !data) return <p className="p-6 text-center" style={{ color: 'var(--ink-3)' }}>Couldn't load this report.</p>;

  return (
    <div>
      <ReportHeaderBar header={data.header} />

      <div className="mb-3 flex items-center justify-end">
        <button
          onClick={() => setSerial((v) => !v)}
          className="rounded-full px-3 py-1.5 text-xs font-bold"
          style={{ background: 'var(--paper-sunk)', color: 'var(--ink-2)' }}
        >
          {serial ? 'Show best bin first' : 'Show by serial order'}
        </button>
      </div>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--ink-3)', borderBottom: '1px solid var(--border-default)' }}>
              <th className="py-2 pr-2">Topic</th>
              <th className="py-2 pr-2">Sub-topic</th>
              <th className="py-2 pr-2">Q#</th>
              <th className="py-2 pr-2">Type</th>
              <th className="py-2 pr-2">Alloc.</th>
              <th className="py-2 pr-2">Your time</th>
              <th className="py-2 pr-2">Marks</th>
              <th className="py-2 pr-2">Bin</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.questionId}
                onClick={() => setDrawerRow(r)}
                className="cursor-pointer transition hover:bg-paper-sunk"
                style={{ borderBottom: '1px solid var(--border-default)' }}
              >
                <td className="py-2 pr-2" style={{ color: 'var(--text-body)' }}>{r.topicName}</td>
                <td className="py-2 pr-2" style={{ color: 'var(--ink-2)' }}>{r.subtopicName}</td>
                <td className="py-2 pr-2" style={{ color: 'var(--text-body)' }}>Q{r.qNumber}</td>
                <td className="py-2 pr-2" style={{ color: 'var(--ink-2)' }}>{r.type}</td>
                <td className="py-2 pr-2" style={{ color: 'var(--text-body)' }}>{fmt(r.allocatedSeconds)}</td>
                <td className="py-2 pr-2" style={{ color: r.overTime ? 'var(--orange-text)' : 'var(--text-body)', fontWeight: r.overTime ? 700 : 400 }}>
                  {fmt(r.secondsTaken)}
                </td>
                <td className="py-2 pr-2" style={{ color: 'var(--text-body)' }}>
                  {r.marksEarned}/{r.maxMarks}
                </td>
                <td className="py-2 pr-2">
                  <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--text-body)' }}>
                    <span className="h-3 w-3 rounded-full" style={{ backgroundColor: BIN_FILL[r.finalBin] }} />
                    {BIN_LABEL[r.finalBin]}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <div className="space-y-2 sm:hidden">
        {rows.map((r) => (
          <button
            key={r.questionId}
            onClick={() => setDrawerRow(r)}
            className="block w-full rounded-xl border-l-4 p-3 text-left"
            style={{ borderLeftColor: BIN_FILL[r.finalBin], background: 'var(--surface-card)', boxShadow: 'var(--shadow-sm)' }}
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold" style={{ color: 'var(--text-strong)' }}>
                Q{r.qNumber} · {r.topicName}
              </span>
              <span className="text-sm" style={{ color: 'var(--text-body)' }}>
                {r.marksEarned}/{r.maxMarks}
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between text-xs" style={{ color: 'var(--ink-3)' }}>
              <span>{r.subtopicName}</span>
              <span style={r.overTime ? { fontWeight: 700, color: 'var(--orange-text)' } : undefined}>{fmt(r.secondsTaken)}</span>
            </div>
          </button>
        ))}
      </div>

      <HelplineDrawer
        open={Boolean(drawerRow)}
        onClose={() => setDrawerRow(null)}
        title={drawerRow ? `Q${drawerRow.qNumber} · ${drawerRow.topicName}` : ''}
        locked={false}
      >
        {drawerRow && (
          <div className="space-y-2 text-sm">
            <p>
              <span style={{ color: 'var(--ink-3)' }}>Sub-topic:</span> {drawerRow.subtopicName}
            </p>
            <p>
              <span style={{ color: 'var(--ink-3)' }}>Bin:</span> {BIN_LABEL[drawerRow.finalBin]}
            </p>
            <p>
              <span style={{ color: 'var(--ink-3)' }}>Marks:</span> {drawerRow.marksEarned}/{drawerRow.maxMarks}
            </p>
            <p>
              <span style={{ color: 'var(--ink-3)' }}>Time:</span> {fmt(drawerRow.secondsTaken)} of {fmt(drawerRow.allocatedSeconds)}
              {drawerRow.overTime ? ' (over)' : ''}
            </p>
            <p className="pt-2 text-xs" style={{ color: 'var(--ink-3)' }}>
              Open this question's task card from your dashboard to review and practise.
            </p>
          </div>
        )}
      </HelplineDrawer>
    </div>
  );
}
