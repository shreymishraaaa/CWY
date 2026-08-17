// The mastery-bin marker — a tinted tile carrying the bin's shape.
//
// Was a drawn "seed sack" illustration. It went for the same reason Sprouty
// did: the audience is Grade 10 and 12 students sitting boards, and this
// component is also rendered on the TEACHER analytics screen, where a row of
// cartoon seed sacks is actively working against the product. The bin ramp
// carries the meaning; it does not need a costume.
import { BinGlyph } from '@/components/ds';
import type { DsBin } from '@/components/ds';
import type { SacInfo, SacKey } from '@/content/sacInfo';
import { InfoTooltip } from '@/components/InfoTooltip';

export function Sack({ bin, size = 50 }: { bin: DsBin; size?: number }) {
  return (
    <div
      aria-hidden="true"
      style={{
        display: 'grid',
        placeItems: 'center',
        width: size,
        height: size,
        borderRadius: 'var(--radius-md)',
        background: `var(--${bin}-bg)`,
        border: `var(--border-bin) solid var(--${bin}-border)`,
        color: `var(--${bin}-text)`,
      }}
    >
      <BinGlyph bin={bin} size={Math.round(size * 0.42)} color="currentColor" title={null} />
    </div>
  );
}

export interface SackRow {
  bin: DsBin;
  label: string;
  count: number;
  note: string;
  /** 0–100 share of this bin's cards that are ready to move up. */
  maturity: number;
  /** Optional ⓘ explaining what this bin means. */
  info?: SacKey | SacInfo;
}

/** The five bins stacked, Pink → Green. */
export function SacksList({ rows }: { rows: SackRow[] }) {
  return (
    <div className="flex flex-col gap-2.5">
      {rows.map((r) => (
        <div
          key={r.bin}
          className="flex items-center gap-3 rounded-xl border border-line bg-paper p-2.5"
        >
          <div className="w-[46px] flex-none">
            <Sack bin={r.bin} size={46} />
          </div>
          <div className="flex-1">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1 text-sm font-bold text-ink">
                {r.label}
                {r.info && <InfoTooltip info={r.info} label={`What ${r.label} means`} />}
              </span>
              <span
                data-numeric=""
                className="text-base font-bold"
                style={{ color: 'var(--brand-ink)' }}
              >
                {r.count}
              </span>
            </div>
            <div className="text-[11px] text-ink-faint">{r.note}</div>
            <div
              className="mt-1.5 h-2 overflow-hidden rounded-full"
              style={{ background: 'var(--track)' }}
            >
              <div
                className="h-full rounded-full"
                style={{ width: `${r.maturity}%`, background: `var(--${r.bin}-border)` }}
              />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
