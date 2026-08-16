// Progress-page analytics: subject-wise and topic-wise mastery (merges Exam +
// Practice attempts — see GET /dashboard/:studentId/analytics-summary) plus a
// ranked list of the student's own common errors. Follows the same recharts +
// bin-color house style as web/src/components/reports/TopicBarChart.tsx; the
// common-errors list mirrors PreSessionBriefing.tsx's plain-list treatment
// (long error text reads better as a list than crammed into bar labels).
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from 'recharts';
import { apiGet } from '@/lib/api';
import type { AnalyticsSummary, SubjectMastery, TopicMastery } from '@/types';
import { Card } from '@/components/ds';

const MASTERY_COLOR = 'var(--brand-forest)';

function MasteryTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload as SubjectMastery | TopicMastery;
  const name =
    'subjectName' in d && !('topicName' in d) ? d.subjectName : (d as TopicMastery).topicName;
  return (
    <div className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white shadow-lg">
      {name}: {d.masteryPct}% mastery · {d.attempts} attempt{d.attempts === 1 ? '' : 's'}
    </div>
  );
}

function MasteryBarChart<T extends { masteryPct: number; attempts: number }>({
  data,
  nameKey,
}: {
  data: T[];
  nameKey: keyof T;
}) {
  const height = Math.max(120, data.length * 40);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 24 }}>
          <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11 }} stroke="#94a3b8" />
          <YAxis
            type="category"
            dataKey={nameKey as string}
            width={120}
            tick={{ fontSize: 11 }}
            stroke="#94a3b8"
          />
          <Tooltip content={<MasteryTooltip />} cursor={{ fill: '#f8fafc' }} />
          <Bar
            dataKey="masteryPct"
            fill={MASTERY_COLOR}
            radius={[0, 6, 6, 0]}
            isAnimationActive
            animationDuration={300}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Threshold labels for the teacher's per-student drill-down (Phase C) — a
 * pure client-side read of data that's already computed, no new pipeline. */
export function topicNeedLabel(
  masteryPct: number,
): 'Needs re-teaching' | 'Needs revision' | 'Solid' {
  if (masteryPct < 40) return 'Needs re-teaching';
  if (masteryPct <= 75) return 'Needs revision';
  return 'Solid';
}

function topicNeedStyle(masteryPct: number): { background: string; color: string } {
  if (masteryPct < 40)
    return { background: 'var(--pink-bg, #fce4ec)', color: 'var(--pink-text, #c2185b)' };
  if (masteryPct <= 75)
    return { background: 'var(--orange-bg, #fff3e0)', color: 'var(--orange-text, #ef6c00)' };
  return { background: 'var(--green-bg)', color: 'var(--green-text)' };
}

/**
 * The chart+list body of the analytics summary, decoupled from data-fetching
 * so it can render both the student's own progress card (AnalyticsCard below)
 * and the teacher's per-student drill-down (TeacherAnalyticsPage.tsx) from
 * the exact same GET /dashboard/:studentId/analytics-summary payload.
 */
export function AnalyticsBreakdown({
  data,
  showNeedLabels = false,
}: {
  data: AnalyticsSummary;
  showNeedLabels?: boolean;
}) {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h3 className="mb-2 text-sm font-semibold text-ink">Subject-wise mastery</h3>
        <MasteryBarChart data={data.subjectBreakdown} nameKey="subjectName" />
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold text-ink">Topic-wise mastery</h3>
        <MasteryBarChart data={data.topicBreakdown} nameKey="topicName" />
        {showNeedLabels && data.topicBreakdown.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1.5">
            {data.topicBreakdown.map((t) => (
              <li key={t.topicId} className="flex items-center justify-between gap-2 text-xs">
                <span className="text-ink-soft">{t.topicName}</span>
                <span
                  className="flex-none rounded-full px-2 py-0.5 font-semibold"
                  style={topicNeedStyle(t.masteryPct)}
                >
                  {topicNeedLabel(t.masteryPct)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold text-ink">Common error rate</h3>
        {data.commonErrors.length === 0 ? (
          <p className="text-sm text-ink-faint">No recurring errors — keep it up!</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.commonErrors.map((e, i) => {
              const maxFreq = data.commonErrors[0].frequency;
              const widthPct = Math.max(6, Math.round((e.frequency / maxFreq) * 100));
              return (
                <li
                  key={`${e.subtopicName}-${i}`}
                  className="relative overflow-hidden rounded-lg border border-line px-3 py-2"
                >
                  <div
                    className="absolute inset-y-0 left-0 rounded-lg"
                    style={{ width: `${widthPct}%`, background: 'var(--surface-sunk)' }}
                    aria-hidden
                  />
                  <div className="relative flex items-center justify-between gap-3 text-sm">
                    <span className="text-ink">
                      <span className="font-medium">{e.subtopicName}:</span> {e.description}
                    </span>
                    <span data-numeric="" className="flex-none text-xs font-semibold text-ink-soft">
                      ×{e.frequency}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

export function AnalyticsCard({
  studentId,
  board,
  grade,
}: {
  studentId: string;
  board: string;
  grade: string;
}) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['analytics-summary', studentId, board, grade],
    queryFn: () =>
      apiGet<AnalyticsSummary>(
        `/dashboard/${studentId}/analytics-summary?board=${board}&grade=${grade}`,
      ),
    enabled: Boolean(studentId && board && grade),
  });

  if (isLoading) {
    return (
      <Card title="Your analytics">
        <div className="h-40 animate-pulse rounded-xl bg-paper-sunk" />
      </Card>
    );
  }
  if (isError || !data) {
    return (
      <Card title="Your analytics">
        <p className="text-sm text-ink-soft">Couldn't load your analytics right now.</p>
      </Card>
    );
  }
  const hint =
    data.totalAttempts === 0
      ? 'Attempt a few practice or exam questions to start filling this in'
      : `Across ${data.totalAttempts} attempt${data.totalAttempts === 1 ? '' : 's'} · Practice + Exam`;

  return (
    <Card title="Your analytics" hint={hint}>
      <AnalyticsBreakdown data={data} />
    </Card>
  );
}
