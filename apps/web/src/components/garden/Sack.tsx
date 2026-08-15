// A mastery-bin "seed sack" — the bins reimagined as a growing harvest.
// Ported from the Daily Garden wireframe; one sack per bin colour.
import type { DsBin } from '@/components/ds';
import type { SacInfo, SacKey } from '@/content/sacInfo';
import { InfoTooltip } from '@/components/InfoTooltip';

export function Sack({ bin, size = 50 }: { bin: DsBin; size?: number }) {
  const v = (suffix: string) => `var(--${bin}-${suffix})`;
  return (
    <svg width={size} height={size * 1.06} viewBox="0 0 100 106" aria-hidden="true">
      <path
        d="M23 38 C18 56 16 76 21 90 C24 98 33 101 40 97 C45 102 55 102 60 97 C67 101 76 98 79 90 C84 76 82 56 77 38 Z"
        fill={v('fill')} stroke={v('deep')} strokeWidth="3.2" strokeLinejoin="round"
      />
      <path d="M27 66 C44 73 58 73 73 65" fill="none" stroke={v('border')} strokeWidth="2.2" strokeLinecap="round" opacity=".5" />
      <ellipse cx="50" cy="32" rx="27" ry="12" fill={v('bg')} stroke={v('deep')} strokeWidth="3.2" />
      <ellipse cx="50" cy="31" rx="18" ry="7" fill={v('deep')} />
      <path d="M74 33 C83 35 85 44 79 49 C76 45 74 39 74 33 Z" fill={v('bg')} stroke={v('deep')} strokeWidth="2.6" strokeLinejoin="round" />
    </svg>
  );
}

export interface SackRow {
  bin: DsBin;
  label: string;
  count: number;
  note: string;
  /** 0–100 maturity for the little progress bar. */
  maturity: number;
  /** Optional ⓘ explaining what this sack/bin means. */
  info?: SacKey | SacInfo;
}

/** The five sacks stacked, pink → green (replanting → ready to harvest). */
export function SacksList({ rows }: { rows: SackRow[] }) {
  return (
    <div className="flex flex-col gap-2.5">
      {rows.map((r) => (
        <div key={r.bin} className="flex items-center gap-3 rounded-xl border border-line bg-paper p-2.5">
          <div className="w-[46px] flex-none"><Sack bin={r.bin} size={46} /></div>
          <div className="flex-1">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1 text-sm font-bold text-ink">
                {r.label} sack
                {r.info && <InfoTooltip info={r.info} label={`What the ${r.label} sack means`} />}
              </span>
              <span data-numeric="" className="text-base font-bold" style={{ color: 'var(--brand-forest)' }}>{r.count}</span>
            </div>
            <div className="text-[11px] text-ink-faint">{r.note}</div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full" style={{ background: 'var(--track)' }}>
              <div className="h-full rounded-full" style={{ width: `${r.maturity}%`, background: `var(--${r.bin}-border)` }} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
