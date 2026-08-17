import type { ButtonHTMLAttributes, CSSProperties, HTMLAttributes, ReactNode } from 'react';
import { BinGlyph } from './BinGlyph';
import type { DsBin } from './BinPill';

export interface BinProps extends Omit<HTMLAttributes<HTMLElement>, 'onClick'> {
  bin?: DsBin;
  name?: ReactNode;
  desc?: ReactNode;
  count?: ReactNode;
  unit?: ReactNode;
  onClick?: ButtonHTMLAttributes<HTMLButtonElement>['onClick'];
}

/**
 * CWY Bin — the mastery-bin column tile (glyph + name · descriptor · big count
 * · unit). Used on the student/teacher concept boards.
 *
 * Renders a real <button> when it is clickable. It used to be a <div> with an
 * onClick and no role, tabIndex or key handler, which made the concept board
 * — the primary way into a topic — reachable only with a pointer.
 */
export function Bin({
  bin = 'green',
  name,
  desc,
  count,
  unit = 'questions',
  onClick,
  style,
  className,
  ...rest
}: BinProps) {
  const label = name ?? bin[0].toUpperCase() + bin.slice(1);
  const tokens = {
    '--bin-bg': `var(--${bin}-bg)`,
    '--bin-border': `var(--${bin}-border)`,
    '--bin-text': `var(--${bin}-text)`,
  } as CSSProperties;

  const body = (
    <>
      <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        {/* The adjacent name already says which bin this is, so the glyph is
            decorative here — it is the redundant non-colour channel, not the
            label. */}
        <BinGlyph bin={bin} size={10} color="currentColor" title={null} />
        <span style={{ fontWeight: 600, fontSize: 'var(--text-xs)' }}>{label}</span>
      </span>
      {desc && (
        <span
          style={{ display: 'block', fontSize: 'var(--text-2xs)', opacity: 0.85, marginTop: '2px' }}
        >
          {desc}
        </span>
      )}
      <span
        data-numeric=""
        style={{
          display: 'block',
          fontSize: 'var(--text-h1)',
          fontWeight: 700,
          textAlign: 'center',
          margin: '6px 0 0',
        }}
      >
        {count}
      </span>
      <span style={{ display: 'block', fontSize: 'var(--text-2xs)', textAlign: 'center', opacity: 0.8 }}>
        {unit}
      </span>
    </>
  );

  const classes = className ? `cwy-bin ${className}` : 'cwy-bin';

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={classes}
        style={{ ...tokens, ...style }}
        {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)}
      >
        {body}
      </button>
    );
  }

  return (
    <div className={classes} style={{ ...tokens, ...style }} {...rest}>
      {body}
    </div>
  );
}
