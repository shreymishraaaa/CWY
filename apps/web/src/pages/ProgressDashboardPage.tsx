// (9) Multi-paper progress — line chart of score %, topic band grid, effort.
// Only meaningful after 3+ papers (API returns eligible:false otherwise).
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiGet } from '@/lib/api';
import { decodeClaims, boardGradeLabel } from '@/lib/auth';
import { BAND_FILL, BAND_LABEL } from '@/lib/bins';
import type { ProgressDashboard } from '@/types';

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function ProgressDashboardPage() {
  const claims = useMemo(() => decodeClaims(), []);
  const sid = claims?.sub ?? '';

  const { data, isLoading, isError } = useQuery({
    queryKey: ['progress-dashboard', sid],
    enabled: Boolean(sid),
    queryFn: () => apiGet<ProgressDashboard>(`/students/${sid}/progress-dashboard`),
  });

  const lineData = useMemo(
    () => (data?.papers ?? []).map((p, i) => ({ name: `P${i + 1}`, date: fmtDate(p.date), pct: p.percentage })),
    [data],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-forest">My Progress</h1>
          <p className="text-sm text-ink-soft">{boardGradeLabel(claims)}</p>
        </div>
        <Link to="/dashboard" className="text-sm font-medium text-ink-soft hover:text-forest">
          ← Dashboard
        </Link>
      </div>

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-2xl bg-paper-sunk" />
      ) : isError || !data ? (
        <p className="p-6 text-center" style={{ color: 'var(--ink-3)' }}>Couldn't load your progress.</p>
      ) : !data.eligible ? (
        <div className="rounded-2xl border border-dashed p-10 text-center" style={{ borderColor: 'var(--border-strong)', background: 'var(--surface-card)' }}>
          <p className="font-bold" style={{ color: 'var(--text-body)' }}>Progress unlocks after 3 papers</p>
          <p className="mt-1 text-sm" style={{ color: 'var(--ink-3)' }}>
            Keep going — take {3 - data.papers.length} more paper{3 - data.papers.length === 1 ? '' : 's'} to see your trend.
          </p>
        </div>
      ) : (
        <>
          {/* Score line chart */}
          <section className="rounded-2xl p-3" style={{ background: 'var(--surface-card)', border: '1px solid var(--border-default)' }}>
            <h2 className="mb-2 text-sm font-bold" style={{ color: 'var(--text-body)' }}>Score over papers</h2>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={lineData} margin={{ top: 8, right: 16, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="var(--ink-3)" />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} stroke="var(--ink-3)" />
                  <Tooltip formatter={(v: number) => `${v}%`} />
                  <Line
                    type="monotone"
                    dataKey="pct"
                    stroke="var(--bin-green)"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    isAnimationActive
                    animationDuration={300}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Topic confidence band grid */}
          <section>
            <h2 className="mb-2 text-sm font-bold" style={{ color: 'var(--text-body)' }}>Topic confidence by paper</h2>
            <div className="overflow-x-auto rounded-2xl" style={{ background: 'var(--surface-card)', border: '1px solid var(--border-default)' }}>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-default)', color: 'var(--ink-3)' }}>
                    <th className="p-2">Topic</th>
                    {data.papers.map((_p, i) => (
                      <th key={i} className="p-2 text-center">
                        P{i + 1}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.confidenceBands.map((tb) => {
                    const byPaper = new Map(tb.points.map((pt) => [pt.studentPaperId, pt.band]));
                    return (
                      <tr key={tb.topicId} style={{ borderBottom: '1px solid var(--border-default)' }}>
                        <td className="p-2 font-semibold" style={{ color: 'var(--text-body)' }}>{tb.topicName}</td>
                        {data.papers.map((p) => {
                          const band = byPaper.get(p.studentPaperId);
                          return (
                            <td key={p.studentPaperId} className="p-2 text-center">
                              {band ? (
                                <span
                                  className="inline-block h-4 w-4 rounded"
                                  style={{ backgroundColor: BAND_FILL[band] }}
                                  title={BAND_LABEL[band]}
                                />
                              ) : (
                                <span style={{ color: 'var(--line-strong)' }}>–</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Effort */}
          <section className="rounded-2xl p-4 text-white" style={{ background: 'var(--brand-forest)' }}>
            <p className="text-sm">
              You've studied <strong>{data.effortMetrics.totalHours} hours</strong> this term ·{' '}
              avg <strong>{data.effortMetrics.avgSessionMin} min/session</strong> ·{' '}
              <strong>{data.effortMetrics.daysPerWeek} days/week</strong>
            </p>
          </section>
        </>
      )}
    </div>
  );
}
