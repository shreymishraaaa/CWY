// (8) Tab 4 — Time Analysis: donut (answering/hints/video/theory) + per-Q bars.
import { useQuery } from '@tanstack/react-query';
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { apiGet } from '@/lib/api';
import type { TimeAnalysisReport } from '@/types';
import { ReportHeaderBar } from '@/components/reports/ReportHeaderBar';
import { ReportSkeleton } from '@/components/reports/ReportSkeleton';

const SEGMENTS = [
  { key: 'answeringSeconds', label: 'Answering', color: 'var(--ink-3)' },
  { key: 'hintSeconds', label: 'Hints', color: 'var(--bin-orange)' },
  { key: 'videoSeconds', label: 'Video', color: 'var(--bin-blue)' },
  { key: 'theorySeconds', label: 'Theory', color: 'var(--bin-purple)' },
] as const;

function mins(s: number): number {
  return Math.round((s / 60) * 10) / 10;
}

export function TimeAnalysisChart({ spId }: { spId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['report', spId, 'time-analysis'],
    queryFn: () => apiGet<TimeAnalysisReport>(`/reports/${spId}/time-analysis`),
  });

  if (isLoading) return <ReportSkeleton variant="time" />;
  if (isError || !data) return <p className="p-6 text-center" style={{ color: 'var(--ink-3)' }}>Couldn't load this report.</p>;

  const pieData = SEGMENTS.map((s) => ({ name: s.label, value: data[s.key], color: s.color })).filter(
    (d) => d.value > 0,
  );
  const maxQTime = Math.max(1, ...data.perQuestion.map((q) => Math.max(q.allocatedSeconds, q.secondsTaken)));

  return (
    <div>
      <ReportHeaderBar header={data.header} />

      {/* Donut */}
      <div className="h-60 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={pieData} dataKey="value" nameKey="name" innerRadius="55%" outerRadius="80%" paddingAngle={2}>
              {pieData.map((d) => (
                <Cell key={d.name} fill={d.color} />
              ))}
            </Pie>
            <Tooltip formatter={(v: number) => `${mins(v)} min`} />
            <Legend />
          </PieChart>
        </ResponsiveContainer>
      </div>

      {/* Insight */}
      {data.hintSeconds >= 300 && (
        <div className="my-4 rounded-2xl p-4 text-sm" style={{ background: 'var(--blue-bg)', color: 'var(--blue-text)', border: '1px solid var(--blue-fill)' }}>
          You spent {mins(data.hintSeconds)} minutes reading hints — consider practising these topics before the next exam.
        </div>
      )}

      {/* Per-question allocated vs actual */}
      <h3 className="mb-2 mt-4 text-sm font-bold" style={{ color: 'var(--text-body)' }}>Allocated vs. actual time</h3>
      <div className="space-y-3">
        {data.perQuestion.map((q) => (
          <div key={q.questionId}>
            <div className="mb-1 flex justify-between text-xs" style={{ color: 'var(--ink-3)' }}>
              <span>Q{q.qNumber}</span>
              <span style={q.overTime ? { fontWeight: 700, color: 'var(--orange-text)' } : undefined}>
                {mins(q.secondsTaken)}m / {mins(q.allocatedSeconds)}m
              </span>
            </div>
            <div className="space-y-1">
              <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--track)' }}>
                <div className="h-full rounded-full" style={{ width: `${(q.allocatedSeconds / maxQTime) * 100}%`, background: 'var(--line-strong)' }} />
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--track)' }}>
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${(q.secondsTaken / maxQTime) * 100}%`,
                    background: q.overTime ? 'var(--bin-orange)' : 'var(--bin-green)',
                  }}
                />
              </div>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs" style={{ color: 'var(--ink-3)' }}>Top bar = allocated · bottom bar = your time (orange if over).</p>
    </div>
  );
}
