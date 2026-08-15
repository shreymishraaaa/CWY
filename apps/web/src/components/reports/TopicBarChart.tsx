// (7) Tab 3 — Topic-wise horizontal bar chart + strongest/watch/priority callouts.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from 'recharts';
import { apiGet } from '@/lib/api';
import { BIN_FILL, BIN_LABEL } from '@/lib/bins';
import type { TopicWiseReport, TopicWiseTopic } from '@/types';
import { ReportHeaderBar } from '@/components/reports/ReportHeaderBar';
import { ReportSkeleton } from '@/components/reports/ReportSkeleton';

interface Datum {
  topicId: string;
  topicName: string;
  pct: number;
  fill: string;
  dominantBin: TopicWiseTopic['dominantBin'];
}

function PctTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload as Datum;
  return (
    <div className="rounded-lg px-3 py-2 text-xs text-white" style={{ background: 'var(--brand-forest)', boxShadow: 'var(--shadow-lg)' }}>
      {d.topicName}: {d.pct}% · {BIN_LABEL[d.dominantBin]}
    </div>
  );
}

export function TopicBarChart({ spId }: { spId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['report', spId, 'topic-wise'],
    queryFn: () => apiGet<TopicWiseReport>(`/reports/${spId}/topic-wise`),
  });
  const [expanded, setExpanded] = useState<string | null>(null);

  if (isLoading) return <ReportSkeleton variant="chart" />;
  if (isError || !data) return <p className="p-6 text-center" style={{ color: 'var(--ink-3)' }}>Couldn't load this report.</p>;

  const chartData: Datum[] = data.topics.map((t) => ({
    topicId: t.topicId,
    topicName: t.topicName,
    pct: t.totalPossible > 0 ? Math.round((t.totalEarned / t.totalPossible) * 100) : 0,
    fill: BIN_FILL[t.dominantBin],
    dominantBin: t.dominantBin,
  }));
  const chartHeight = Math.max(160, chartData.length * 44);

  return (
    <div>
      <ReportHeaderBar header={data.header} />

      <div className="flex flex-col gap-4 lg:flex-row">
        {/* Chart */}
        <div className="flex-1">
          <div style={{ height: chartHeight }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ left: 8, right: 16 }}>
                <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11 }} stroke="var(--ink-3)" />
                <YAxis
                  type="category"
                  dataKey="topicName"
                  width={120}
                  tick={{ fontSize: 11 }}
                  stroke="var(--ink-3)"
                />
                <Tooltip content={<PctTooltip />} cursor={{ fill: 'var(--paper-sunk)' }} />
                <Bar
                  dataKey="pct"
                  radius={[0, 6, 6, 0]}
                  onClick={(d: Datum) => setExpanded((cur) => (cur === d.topicId ? null : d.topicId))}
                  isAnimationActive
                  animationDuration={300}
                >
                  {chartData.map((d) => (
                    <Cell key={d.topicId} fill={d.fill} cursor="pointer" />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Expanded sub-topic breakdown */}
          {expanded && (
            <div className="mt-2 rounded-xl p-3" style={{ background: 'var(--surface-card)', border: '1px solid var(--border-default)' }}>
              <p className="mb-2 text-xs font-bold" style={{ color: 'var(--ink-3)' }}>Sub-topic breakdown</p>
              <div className="space-y-1">
                {data.topics
                  .find((t) => t.topicId === expanded)
                  ?.questions.map((q) => (
                    <div key={q.questionId} className="flex items-center justify-between text-sm">
                      <span className="flex items-center gap-2" style={{ color: 'var(--text-body)' }}>
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: BIN_FILL[q.finalBin] }} />
                        {q.subtopicName}
                      </span>
                      <span style={{ color: 'var(--ink-3)' }}>
                        {q.marksEarned}/{q.maxMarks}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>

        {/* Callouts */}
        <div className="space-y-2 lg:w-56">
          <Callout
            tone="green"
            icon="🟢"
            title="Strongest"
            names={data.strongestTopic ? [data.strongestTopic.topicName] : []}
            blurb="You're solid here"
          />
          <Callout
            tone="blue"
            icon="👀"
            title="Watch"
            names={data.watchTopics.map((t) => t.topicName)}
            blurb="A little practice puts these in Green"
          />
          <Callout
            tone="orange"
            icon="🆘"
            title="Priority"
            names={data.weakestTopics.map((t) => t.topicName)}
            blurb="Focus here for the biggest marks gain"
          />
        </div>
      </div>
    </div>
  );
}

function Callout({
  tone,
  icon,
  title,
  names,
  blurb,
}: {
  tone: 'green' | 'blue' | 'orange';
  icon: string;
  title: string;
  names: string[];
  blurb: string;
}) {
  const bg = { green: 'var(--green-bg)', blue: 'var(--blue-bg)', orange: 'var(--orange-bg)' }[tone];
  return (
    <div className="rounded-2xl p-3" style={{ background: bg }}>
      <p className="text-sm font-bold" style={{ color: 'var(--text-strong)' }}>
        {icon} {title}
      </p>
      <p className="mt-0.5 text-sm" style={{ color: 'var(--text-body)' }}>{names.length ? names.join(', ') : '—'}</p>
      <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-3)' }}>{blurb}</p>
    </div>
  );
}
