import type { DsBin } from './BinPill';

const SHAPE: Record<DsBin, { path: string; filled: boolean; label: string }> = {
  green: { path: 'M5 0.6a4.4 4.4 0 1 1 0 8.8 4.4 4.4 0 0 1 0-8.8z', filled: true, label: 'Green' },
  purple: {
    path: 'M5 0.6a4.4 4.4 0 1 1 0 8.8 4.4 4.4 0 0 1 0-8.8zm0 2.2a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4z',
    filled: true,
    label: 'Purple',
  },
  blue: { path: 'M1 1h8v8H1z', filled: true, label: 'Blue' },
  orange: { path: 'M5 0.7 9.6 9.3H0.4z', filled: true, label: 'Orange' },
  pink: { path: 'M5 0.8 9.2 5 5 9.2 0.8 5z', filled: false, label: 'Pink' },
};

export interface BinGlyphProps {
  bin: DsBin;
  size?: number;
  color?: string;
  title?: string | null;
}

export function BinGlyph({ bin, size = 10, color, title }: BinGlyphProps) {
  const shape = SHAPE[bin];
  const tone = color ?? `var(--${bin}-border)`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 10 10"
      style={{ flex: 'none', display: 'block' }}
      role={title ? 'img' : undefined}
      aria-label={title ?? undefined}
      aria-hidden={title ? undefined : true}
    >
      <path
        d={shape.path}
        fill={shape.filled ? tone : 'none'}
        stroke={tone}
        strokeWidth={shape.filled ? 0 : 1.6}
        strokeLinejoin="round"
        fillRule="evenodd"
      />
    </svg>
  );
}

export { SHAPE as BIN_SHAPE };
