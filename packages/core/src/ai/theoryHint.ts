/**
 * The third-attempt theory note, written for the question itself.
 *
 * The "Read Theory" drawer shows CWY's stored note for the question's
 * sub-topic — and a paper read out of a teacher's PDF usually lands on a
 * sub-topic that has no note, or under one made for the upload, so the drawer
 * showed only the sub-topic's name. This explains the idea THIS question tests,
 * beside whatever stored note there is, never instead of it.
 *
 * The same shape as the video hint (`videoHint.ts`): asked for separately once
 * the CONTENT tier is open, so the attempt response never waits on a model,
 * and every failure falls back to what the drawer already shows.
 *
 * The model is never given the answer key, and the student still has a try
 * left: on top of both guardrail layers, a deterministic check drops any
 * sentence or point that quotes an option, and the whole note when its title
 * does.
 */

import { z } from 'zod';
import type { Board, Grade } from '@cwy/config';
import {
  GeminiNotConfigured,
  ThinkingLevel,
  generateJson,
  isGeminiConfigured,
} from './providers/gemini';
import { theoryHintHumanPrompt, theoryHintSystemPrompt } from './prompts';
import { screenInput, screenOutput } from './guardrails';
import { quotesAnOption } from './videoHint';

/** A title, a few sentences and three points. A runaway response is cut, not billed. */
export const THEORY_HINT_MAX_OUTPUT_TOKENS = 600;
/** The student is mid-paper; past this, the stored note is the better answer. */
const THEORY_HINT_TIMEOUT_MS = 15_000;

const QUESTION_CHARS = 1_200;
const OPTION_CHARS = 200;
const LABEL_CHARS = 120;
const MAX_OPTIONS = 6;
const MAX_POINTS = 3;

// The JSON Schema constrains what the model emits; the Zod schema is what
// actually validates it. Kept adjacent so the two cannot drift apart.
export const theoryHintResponseSchema = z.object({
  title: z.string().trim().min(2).max(120),
  explanation: z.string().trim().min(10).max(1_200),
  keyPoints: z.array(z.string().trim().max(240)).default([]),
});
export type TheoryHintResponse = z.infer<typeof theoryHintResponseSchema>;

export const theoryHintJsonSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    explanation: { type: 'string' },
    keyPoints: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'explanation', 'keyPoints'],
} as const;

const clamp = (s: string, n: number): string => s.trim().slice(0, n);

export interface TheoryHint {
  title: string;
  explanation: string;
  keyPoints: string[];
}

/** `text` with every sentence that quotes an option taken out; empty when none survives. */
export function sentencesWithoutOptionQuotes(text: string, options: readonly string[]): string {
  return (text.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [])
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence && !quotesAnOption(sentence, options))
    .join(' ');
}

/**
 * The model's note with every part that quotes an option taken out, or null
 * when nothing safe is left: a title that quotes one discards the lot, since it
 * frames everything below it.
 */
export function withoutOptionQuotes(
  note: TheoryHintResponse,
  options: readonly string[],
): TheoryHint | null {
  if (quotesAnOption(note.title, options)) return null;
  const explanation = sentencesWithoutOptionQuotes(note.explanation, options);
  if (!explanation) return null;
  const keyPoints = note.keyPoints
    .map((point) => point.trim())
    .filter((point) => point && !quotesAnOption(point, options))
    .slice(0, MAX_POINTS);
  return { title: note.title, explanation, keyPoints };
}

/**
 * A short note on the idea the question tests, or null when the drawer should
 * keep to the stored note: a guardrail tripped, or nothing usable survived.
 *
 * Throws `GeminiNotConfigured` without a key and the provider's errors once its
 * retries are spent; the route treats every throw as "fall back".
 */
export async function theoryHintFor(args: {
  board: Board;
  grade: Grade;
  subject: string;
  topic: string;
  subtopic: string;
  question: string;
  options: string[];
}): Promise<TheoryHint | null> {
  if (!isGeminiConfigured()) throw new GeminiNotConfigured();

  const input = {
    subject: clamp(args.subject, LABEL_CHARS),
    topic: clamp(args.topic, LABEL_CHARS),
    subtopic: clamp(args.subtopic, LABEL_CHARS),
    question: clamp(args.question, QUESTION_CHARS),
    options: args.options.slice(0, MAX_OPTIONS).map((o) => clamp(o, OPTION_CHARS)),
  };
  if (!input.question) return null;

  // Layer 1. Question text is teacher- or CWY-authored, not the student's —
  // but a school's own upload is still content from outside this prompt.
  const everythingIn = [
    input.subject,
    input.topic,
    input.subtopic,
    input.question,
    ...input.options,
  ];
  if (screenInput(everythingIn.join('\n'), { surface: 'theory_hint' }).tripped) return null;

  const result = await generateJson({
    system: theoryHintSystemPrompt(args.board, args.grade),
    user: theoryHintHumanPrompt(input),
    schema: theoryHintResponseSchema,
    responseJsonSchema: theoryHintJsonSchema,
    maxOutputTokens: THEORY_HINT_MAX_OUTPUT_TOKENS,
    thinkingLevel: ThinkingLevel.LOW,
    timeoutMs: THEORY_HINT_TIMEOUT_MS,
    surface: 'theory_hint',
  });

  // Layer 2, over every field: one trip discards the lot.
  const everythingOut = [result.title, result.explanation, ...result.keyPoints].join('\n');
  if (screenOutput(everythingOut, { surface: 'theory_hint' }).tripped) return null;

  return withoutOptionQuotes(result, input.options);
}
