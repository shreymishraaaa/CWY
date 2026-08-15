// Color math shared by the mastery-sack visuals (tints + accessible text-on-
// color). Ported from the CWY Design System mockup's Component.tint/ink/lum
// helpers so every screen derives shades from the same 5 base hex colors
// instead of hand-picking new ones.

type Rgb = [number, number, number];

function toRgb(hex: string): Rgb {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: Rgb): string {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

function relLuminance([r, g, b]: Rgb): number {
  const ch = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

function contrast(l1: number, l2: number): number {
  const [a, b] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (a + 0.05) / (b + 0.05);
}

/** `hex` at `alpha` opacity, as an `rgba()` string — for tinted tile backgrounds. */
export function tint(hex: string, alpha: number): string {
  const [r, g, b] = toRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * Darkens `hex` until it clears ~4.6:1 contrast on white, so a mastery-sack
 * color can be used as TEXT (or behind white text) without failing AA.
 * Derived, so it tracks the palette automatically if the tokens ever change.
 */
export function ink(hex: string): string {
  let rgb = toRgb(hex);
  for (let i = 0; i < 40; i++) {
    if (contrast(1, relLuminance(rgb)) >= 5.4) break;
    rgb = rgb.map((v) => v * 0.93) as Rgb;
  }
  return toHex(rgb);
}

/** Which of white / near-black text reads best on top of `hex`. */
export function labelOn(hex: string): '#ffffff' | '#12210a' {
  const l = relLuminance(toRgb(hex));
  const onWhite = contrast(1, l);
  const onDark = contrast(l, relLuminance(toRgb('#12210a')));
  return onDark > onWhite ? '#12210a' : '#ffffff';
}
