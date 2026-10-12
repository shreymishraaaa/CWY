/**
 * The third-attempt video, aimed at the student's own mistake.
 *
 * After a second wrong answer the CONTENT tier unlocks a video. A link chosen
 * by the teacher still plays as it always did; what this replaces is the
 * fallback — a YouTube search for the whole sub-topic — with a search for the
 * idea the student's chosen option shows they are missing.
 *
 * Interactive but not blocking: the attempt response never waits on this. The
 * exam asks for it separately once the tier is open, and shows the sub-topic
 * search until it arrives — so a slow or failed call costs the student nothing.
 *
 * Bounded per rule 8: every string is clamped before the prompt is built, the
 * output is a few dozen tokens, the provider's retry ladder is finite and never
 * retries a quota error, and both guardrail layers run. On top of Layer 2, a
 * deterministic check drops any part of the answer that quotes an option: the
 * model is never given the key, but the student still has an attempt left, and
 * "the answer is 12" must not reach them by any route.
 */

import { z } from 'zod';
import type { Board, Grade } from '@cwy/config';
import { gradeLabel } from '@cwy/config';
import {
  GeminiNotConfigured,
  ThinkingLevel,
  generateJson,
  isGeminiConfigured,
} from './providers/gemini';
import { videoHintHumanPrompt, videoHintSystemPrompt } from './prompts';
import { screenInput, screenOutput } from './guardrails';

/** A query and one sentence. A runaway response is cut, not billed. */
export const VIDEO_HINT_MAX_OUTPUT_TOKENS = 256;
/** The student is mid-paper; past this, the sub-topic search is the better answer. */
const VIDEO_HINT_TIMEOUT_MS = 10_000;

const QUESTION_CHARS = 1_200;
const OPTION_CHARS = 200;
const LABEL_CHARS = 120;
const MAX_OPTIONS = 6;

// The JSON Schema constrains what the model emits; the Zod schema is what
// actually validates it. Kept adjacent so the two cannot drift apart.
export const videoHintResponseSchema = z.object({
  query: z.string().trim().min(3).max(160),
  focus: z.string().trim().max(300).default(''),
});
export type VideoHintResponse = z.infer<typeof videoHintResponseSchema>;

export const videoHintJsonSchema = {
  type: 'object',
  properties: {
    query: { type: 'string' },
    focus: { type: 'string' },
  },
  required: ['query', 'focus'],
} as const;

const clamp = (s: string, n: number): string => s.trim().slice(0, n);

/** Lower-case, LaTeX delimiters and punctuation folded to spaces. */
const fold = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[$\\{}()[\],.;:!?'"`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Does `text` quote any option? Long options match as a substring; short ones
 * ("12", "x = 2") only as a whole token run, or every "Class 10" would trip.
 */
export function quotesAnOption(text: string, options: readonly string[]): boolean {
  const hay = ` ${fold(text)} `;
  return options.some((option) => {
    const needle = fold(option);
    if (!needle) return false;
    return needle.length >= 8 ? hay.includes(needle) : hay.includes(` ${needle} `);
  });
}

export interface VideoHint {
  query: string;
  /** Empty when the model's sentence was dropped by a check. */
  focus: string;
}

/**
 * A search aimed at the misconception behind `chosen`, or null when the call
 * should fall back to the sub-topic search: a guardrail tripped, the answer
 * quoted an option, or nothing usable came back.
 *
 * Throws `GeminiNotConfigured` without a key and the provider's errors once its
 * retries are spent; the route treats every throw as "fall back".
 */
export async function videoHintFor(args: {
  board: Board;
  grade: Grade;
  subject: string;
  topic: string;
  subtopic: string;
  question: string;
  options: string[];
  /** 0-based index of the option the student chose on their second attempt. */
  chosen: number;
}): Promise<VideoHint | null> {
  if (!isGeminiConfigured()) throw new GeminiNotConfigured();

  const input = {
    subject: clamp(args.subject, LABEL_CHARS),
    topic: clamp(args.topic, LABEL_CHARS),
    subtopic: clamp(args.subtopic, LABEL_CHARS),
    question: clamp(args.question, QUESTION_CHARS),
    options: args.options.slice(0, MAX_OPTIONS).map((o) => clamp(o, OPTION_CHARS)),
    chosen: args.chosen,
  };
  if (input.chosen < 0 || input.chosen >= input.options.length) return null;

  // Layer 1. Question text is teacher- or CWY-authored, not the student's —
  // but a school's own bank is still content from outside this prompt.
  const everythingIn = [input.subject, input.topic, input.subtopic, input.question, ...input.options];
  if (screenInput(everythingIn.join('\n'), { surface: 'video_hint' }).tripped) return null;

  const result = await generateJson({
    system: videoHintSystemPrompt(args.board, args.grade),
    user: videoHintHumanPrompt(input),
    schema: videoHintResponseSchema,
    responseJsonSchema: videoHintJsonSchema,
    maxOutputTokens: VIDEO_HINT_MAX_OUTPUT_TOKENS,
    thinkingLevel: ThinkingLevel.LOW,
    timeoutMs: VIDEO_HINT_TIMEOUT_MS,
    surface: 'video_hint',
  });

  // Layer 2, over both fields: one trip discards the lot.
  if (screenOutput(`${result.query}\n${result.focus}`, { surface: 'video_hint' }).tripped) {
    return null;
  }

  // The query is told to open with "<board> Class <grade>"; that prefix is not
  // a quote of an option even when an option happens to be "10".
  const prefix = `${args.board} Class ${gradeLabel(args.grade)}`;
  const queryBody = result.query.toLowerCase().startsWith(prefix.toLowerCase())
    ? result.query.slice(prefix.length)
    : result.query;
  if (quotesAnOption(queryBody, input.options)) return null;

  const focus = quotesAnOption(result.focus, input.options) ? '' : result.focus;
  return { query: result.query, focus };
}
