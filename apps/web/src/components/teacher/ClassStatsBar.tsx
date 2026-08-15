// (7) Class stats bar: avg score, total students, stacked bin breakdown.
import type { BinColor, TeacherOverview } from '@/types';
import { BIN_FILL, BIN_LABEL, BIN_ORDER } from '@/lib/bins';

interface ClassStatsBarProps {
  overview: TeacherOverview;
  ageMinutes: number;
  onRefresh: () => void;
}

export function ClassStatsBar({ overview, ageMinutes, onRefresh }: ClassStatsBarProps) {
  const { classStats, totalStudents, header } = overview;
  const total = (Object.values(classStats.topBinCounts) as number[]).reduce((a, b) => a + b, 0) || 1;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-4">
        <Stat label="Avg score" value={`${classStats.avgScore}`} />
        <Stat label="Avg %" value={`${classStats.avgPercentage}%`} />
        <Stat label="Students" value={`${totalStudents}`} />
        <div className="ml-auto flex items-center gap-2 text-xs text-slate-400">
          <span>Updated {ageMinutes < 1 ? 'just now' : `${Math.round(ageMinutes)} min ago`}</span>
          <button onClick={onRefresh} className="rounded-full bg-slate-100 px-2 py-1 font-semibold text-slate-600 hover:bg-slate-200">
            Refresh
          </button>
        </div>
      </div>

      {/* Stacked mini bar */}
      <div className="mt-3">
        <div className="flex h-3 w-full overflow-hidden rounded-full">
          {BIN_ORDER.map((bin: BinColor) => {
            const count = classStats.topBinCounts[bin];
            if (!count) return null;
            return (
              <div
                key={bin}
                style={{ width: `${(count / total) * 100}%`, backgroundColor: BIN_FILL[bin] }}
                title={`${BIN_LABEL[bin]}: ${count}`}
              />
            );
          })}
        </div>
        <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-slate-500">
          {BIN_ORDER.map((bin) => (
            <span key={bin} className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: BIN_FILL[bin] }} />
              {BIN_LABEL[bin]} {classStats.topBinCounts[bin]}
            </span>
          ))}
        </div>
      </div>

      <p className="mt-2 text-[11px] text-slate-400">Marking guidance: {header.markingSchemeTerm}</p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-slate-400">{label}</p>
      <p className="text-lg font-bold text-slate-900">{value}</p>
    </div>
  );
}
