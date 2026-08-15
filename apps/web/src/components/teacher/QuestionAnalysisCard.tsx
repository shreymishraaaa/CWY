// (8) Question analysis card (teacher view). Stacked bin bar + common errors +
// action badge. Expand reveals the per-bin counts.
import { useState } from 'react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { BinColor, QuestionStat, RecommendedAction } from '@/types';
import { BIN_FILL, BIN_LABEL, BIN_ORDER } from '@/lib/bins';

interface Props {
  stat: QuestionStat;
  index: number;
  action?: RecommendedAction;
}

function actionBadge(stat: QuestionStat, action?: RecommendedAction): { text: string; cls: string } {
  const total = (Object.values(stat.binCounts) as number[]).reduce((a, b) => a + b, 0) || 1;
  const struggling = stat.binCounts.PINK + stat.binCounts.ORANGE;
  if (stat.overThreshold) {
    return { text: `🔴 Re-teach (${Math.round((struggling / total) * 100)}% struggling)`, cls: 'bg-red-50 text-red-700' };
  }
  if (action?.type === 'PEER_PAIR') {
    const helpers = stat.binCounts.GREEN + stat.binCounts.PURPLE;
    return { text: `👥 Peer Pairs (${Math.min(struggling, helpers)} suggestions)`, cls: 'bg-blue-50 text-blue-700' };
  }
  return { text: '✅ Well understood', cls: 'bg-green-50 text-green-700' };
}

export function QuestionAnalysisCard({ stat, index, action }: Props) {
  const [expanded, setExpanded] = useState(false);
  const badge = actionBadge(stat, action);

  // Single stacked horizontal bar (one row, one series per bin).
  const row: Record<string, number> & { name: string } = { name: `Q${index + 1}` } as never;
  BIN_ORDER.forEach((bin) => (row[bin] = stat.binCounts[bin]));

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-slate-900">Q{index + 1}</p>
          <p className="text-xs text-slate-500">{stat.subtopicName}</p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${badge.cls}`}>{badge.text}</span>
      </div>

      {/* Stacked bin bar */}
      <div className="mt-3 h-12 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={[row]} layout="vertical" margin={{ top: 0, right: 8, bottom: 0, left: 8 }}>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="name" hide />
            <Tooltip />
            {BIN_ORDER.map((bin: BinColor) => (
              <Bar key={bin} dataKey={bin} stackId="a" fill={BIN_FILL[bin]} radius={2} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Common errors */}
      {stat.commonErrors.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-xs text-slate-600">
          {stat.commonErrors.slice(0, 3).map((e, i) => (
            <li key={i}>
              • {e.description} <span className="text-slate-400">({e.frequency})</span>
            </li>
          ))}
        </ul>
      )}

      <button onClick={() => setExpanded((v) => !v)} className="mt-2 text-xs font-medium text-slate-500 hover:text-slate-800">
        {expanded ? 'Hide breakdown' : 'Expand breakdown'}
      </button>
      {expanded && (
        <div className="mt-2 flex flex-wrap gap-3 rounded-lg bg-slate-50 p-2 text-xs">
          {BIN_ORDER.map((bin) => (
            <span key={bin} className="flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: BIN_FILL[bin] }} />
              {BIN_LABEL[bin]}: <strong>{stat.binCounts[bin]}</strong>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
