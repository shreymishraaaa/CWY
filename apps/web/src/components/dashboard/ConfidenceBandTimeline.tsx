// (8) Confidence band timeline (Recharts area chart, one per topic).
// Unlocks after 3+ papers; otherwise shows an empty state.
import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from 'recharts';
import type { TimelineTopic } from '@/types';
import { BAND_BLURB, BAND_FILL, BAND_LABEL, BAND_LEVEL } from '@/lib/bins';

const MIN_PAPERS = 3;

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function levelToBand(level: number): keyof typeof BAND_LABEL {
  if (level >= 3) return 'GREEN';
  if (level >= 2) return 'BLUE';
  return 'ORANGE_PINK';
}

function BandTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as { paperLabel: string; topicName: string; level: number };
  const band = levelToBand(p.level);
  return (
    <div className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white shadow-lg">
      {p.paperLabel} — {p.topicName}: {BAND_LABEL[band]} ({BAND_BLURB[band]})
    </div>
  );
}

export function ConfidenceBandTimeline({ topics }: { topics: TimelineTopic[] }) {
  const eligible = useMemo(() => topics.filter((t) => t.papers.length >= MIN_PAPERS), [topics]);

  // Empty state: no topic has 3+ papers yet.
  if (eligible.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
        <p className="font-semibold text-slate-700">Confidence Timeline locked</p>
        <p className="mt-1 text-sm text-slate-500">
          Take 3 papers to unlock your Confidence Timeline.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {eligible.map((topic) => {
        const data = topic.papers.map((p, i) => ({
          paperLabel: `Paper ${i + 1}`,
          topicName: topic.topicName,
          date: fmtDate(p.date),
          level: BAND_LEVEL[p.band],
          band: p.band,
        }));
        // Colour the area by the latest band.
        const latestBand = topic.papers[topic.papers.length - 1].band;
        const stroke = BAND_FILL[latestBand];
        const gradientId = `band-${topic.topicId}`;

        return (
          <div key={topic.topicId} className="rounded-2xl border border-slate-200 bg-white p-3">
            <h4 className="mb-2 px-1 text-sm font-semibold text-slate-800">{topic.topicName}</h4>
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={stroke} stopOpacity={0.35} />
                      <stop offset="95%" stopColor={stroke} stopOpacity={0.04} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                  <YAxis
                    domain={[1, 3]}
                    ticks={[1, 2, 3]}
                    tickFormatter={(v: number) => BAND_LABEL[levelToBand(v)]}
                    tick={{ fontSize: 11 }}
                    width={84}
                    stroke="#94a3b8"
                  />
                  <Tooltip content={<BandTooltip />} />
                  <Area
                    type="stepAfter"
                    dataKey="level"
                    stroke={stroke}
                    strokeWidth={2}
                    fill={`url(#${gradientId})`}
                    dot={{ r: 3, fill: stroke }}
                    isAnimationActive
                    animationDuration={300}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        );
      })}
    </div>
  );
}
