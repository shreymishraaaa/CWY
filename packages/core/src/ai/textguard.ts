import { logger } from '@cwy/config';

export const TRUNCATION_MARKER = '\n\n[TRUNCATED — original exceeded size limit]';

export const INPUT_LIMITS = {
  ocr: 20_000,
  paper: 60_000,
  tutor: 4_000,
} as const;

export function clamp(text: string, limit: number, { surface = 'unknown' } = {}): string {
  if (text.length <= limit) return text;
  logger.warn('AI input clamped', { from: text.length, to: limit, surface });
  return text.slice(0, limit) + TRUNCATION_MARKER;
}
