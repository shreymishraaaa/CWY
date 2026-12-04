export function fontPx(px: number): string {
  return `max(var(--font-min), calc(${px}px + var(--font-bump)))`;
}
