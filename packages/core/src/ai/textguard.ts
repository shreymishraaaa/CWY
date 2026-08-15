/**
 * Input-size guard: clamp text before it enters any AI prompt.
 *
 * Protects the context window and the bill. Truncation is marked visibly so both
 * the model and any reviewing human know content was cut, rather than silently
 * grading or solving a fragment as though it were the whole answer.
 */

import { logger } from '@cwy/config';

export const TRUNCATION_MARKER = '\n\n[TRUNCATED — original exceeded size limit]';

/** Per-surface input caps, carried over from the Python service's settings. */
export const INPUT_LIMITS = {
  /** Grading and typed doubt. */
  ocr: 20_000,
  paper: 60_000,
  tutor: 4_000,
} as const;

/**
 * Return `text` unchanged if within `limit` characters, else truncate and mark.
 *
 * A clamp is not an error, but a rising clamp rate is a signal worth seeing: it
 * means real work is being truncated and the caps should be re-checked against
 * current provider limits and cost. Hence the log line.
 */
export function clamp(text: string, limit: number, { surface = 'unknown' } = {}): string {
  if (text.length <= limit) return text;
  logger.warn('AI input clamped', { from: text.length, to: limit, surface });
  return text.slice(0, limit) + TRUNCATION_MARKER;
}
