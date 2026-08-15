import { useState, type HTMLAttributes, type ReactNode } from 'react';
import type { DsBin } from './BinPill';

const BIN: Record<DsBin, { bg: string; border: string; text: string }> = {
  green: { bg: 'var(--green-bg)', border: 'var(--green-border)', text: 'var(--green-text)' },
  purple: { bg: 'var(--purple-bg)', border: 'var(--purple-border)', text: 'var(--purple-text)' },
  blue: { bg: 'var(--blue-bg)', border: 'var(--blue-border)', text: 'var(--blue-text)' },
  orange: { bg: 'var(--orange-bg)', border: 'var(--orange-border)', text: 'var(--orange-text)' },
  pink: { bg: 'var(--pink-bg)', border: 'var(--pink-border)', text: 'var(--pink-text)' },
};

export interface BinProps extends HTMLAttributes<HTMLDivElement> {
  bin?: DsBin;
  name?: ReactNode;
  desc?: ReactNode;
  count?: ReactNode;
  unit?: ReactNode;
}

/**
 * CWY Bin — the mastery-bin column tile (name · descriptor · big count · unit).
 * Used on the student/teacher concept boards.
 */
export function Bin({ bin = 'green', name, desc, count, unit = 'questions', onClick, style, ...rest }: BinProps) {
  const c = BIN[bin];
  const [hover, setHover] = useState(false);
  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        background: c.bg,
        border: `1.5px solid ${c.border}`,
        borderRadius: 'var(--radius-md)',
        padding: '12px',
        color: c.text,
        cursor: onClick ? 'pointer' : 'default',
        transition: 'transform var(--dur-fast) var(--ease-standard)',
        transform: hover && onClick ? 'translateY(-2px)' : 'none',
        ...style,
      }}
      {...rest}
    >
      <div style={{ fontFamily: 'var(--font-sans)', fontWeight: 600, fontSize: '13px' }}>
        {name ?? bin[0].toUpperCase() + bin.slice(1)}
      </div>
      {desc && <div style={{ fontSize: '11px', opacity: 0.85, marginTop: '2px' }}>{desc}</div>}
      <div data-numeric="" style={{ fontSize: '26px', fontWeight: 700, textAlign: 'center', margin: '6px 0 0' }}>
        {count}
      </div>
      <div style={{ fontSize: '11px', textAlign: 'center', opacity: 0.8 }}>{unit}</div>
    </div>
  );
}
