/**
 * Language/script detection for Hindi support.
 *
 * v1 only DETECTS Devanagari and routes to an AI4Bharat Dhruva stub that returns
 * a placeholder; real Hindi grading lands in a later phase. Grading treats the
 * stub's status as an error flag and sends the answer to manual review, so a
 * Hindi answer is never silently marked wrong.
 */

import { logger } from '@cwy/config';

/**
 * Matches any character in the Devanagari script.
 *
 * A Unicode script property rather than a codepoint range, because that is a
 * direct translation of the Python original's `"DEVANAGARI" in
 * unicodedata.name(ch)` test: it covers the main block AND Devanagari Extended
 * (U+A8E0–U+A8FF), which a hand-written `[\u0900-\u097F]` range would silently
 * miss.
 */
const DEVANAGARI = /\p{Script=Devanagari}/u;

/** True if any character belongs to the Devanagari script. */
export function containsDevanagari(text: string): boolean {
  return DEVANAGARI.test(text);
}

export interface DhruvaStubResult {
  provider: string;
  status: string;
  message: string;
  echo: string;
}

/** AI4Bharat Dhruva placeholder (v1 stub). */
export function routeDhruvaStub(text: string): DhruvaStubResult {
  logger.info('Devanagari input detected; routing to AI4Bharat Dhruva stub');
  return {
    provider: 'ai4bharat-dhruva',
    status: 'stub',
    message:
      'Hindi grading is not available in v1; routed to AI4Bharat Dhruva (placeholder).',
    echo: text.slice(0, 200),
  };
}
