/**
 * The Pink rung: the question broken into steps, written for the question
 * itself.
 *
 * The ladder gives a hint after the first wrong try, a video and a theory note
 * after the second, and when the third is wrong too the question closes in
 * Pink and opens its scaffold. CWY's authored scaffold covers a sub-topic, and
 * almost none are written yet, so on its own the rung was a promise. This
 * walks the student up THIS question from the idea it rests on, beside the
 * authored levels whenever there are some, never instead of them.
 *
 * The same shape as the theory note (`theoryHint.ts`): asked for separately
 * once the question is Pink, so the attempt response never waits on a model,
 * and every failure leaves the authored scaffold as the answer.
 *
 * The question is closed, but the paper is still open and the task card it
 * became is reattempted later, so the answer must not reach the student by
 * this route either. The model is never given the key, and on top of both
 * guardrail layers a deterministic check drops any sentence that quotes an
 * option, any step whose title does, and the whole scaffold when its title
 * does.
 */

import { z } from 'zod';
import type { Board, Grade, ScaffoldSteps } from '@cwy/config';
import {
  GeminiNotConfigured,
  ThinkingLevel,
  generateJson,
  isGeminiConfigured,
} from './providers/gemini';
import { scaffoldStepsHumanPrompt, scaffoldStepsSystemPrompt } from './prompts';
import { screenInput, screenOutput } from './guardrails';
import { quotesAnOption } from './videoHint';
import { sentencesWithoutOptionQuotes } from './theoryHint';

/** A title and five short steps. A runaway response is cut, not billed. */
export const SCAFFOLD_STEPS_MAX_OUTPUT_TOKENS = 900;
/** The question is closed and the authored scaffold already shows; past this, give up. */
const SCAFFOLD_STEPS_TIMEOUT_MS = 15_000;

const QUESTION_CHARS = 1_200;
const OPTION_CHARS = 200;
const LABEL_CHARS = 120;
const MAX_OPTIONS = 6;
const MAX_STEPS = 5;
/** One step is a hint, not a scaffold. */
const MIN_STEPS = 2;

// The JSON Schema constrains what the model emits; the Zod schema is what
// actually validates it. Kept adjacent so the two cannot drift apart.
export const scaffoldStepsResponseSchema = z.object({
  title: z.string().trim().min(2).max(160),
  steps: z
    .array(
      z.object({
        title: z.string().trim().max(160),
        detail: z.string().trim().max(800),
      }),
    )
    .default([]),
});
export type ScaffoldStepsResponse = z.infer<typeof scaffoldStepsResponseSchema>;

export const scaffoldStepsJsonSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['title', 'detail'],
      },
    },
  },
  required: ['title', 'steps'],
} as const;

const clamp = (s: string, n: number): string => s.trim().slice(0, n);

/**
 * The model's steps with every part that quotes an option taken out, or null
 * when too little is left to climb: a title that quotes one discards the lot,
 * since it frames every step below it.
 */
export function stepsWithoutOptionQuotes(
  scaffold: ScaffoldStepsResponse,
  options: readonly string[],
): ScaffoldSteps | null {
  if (quotesAnOption(scaffold.title, options)) return null;
  const steps = scaffold.steps
    .map((step) => ({
      title: step.title.trim(),
      detail: sentencesWithoutOptionQuotes(step.detail, options),
    }))
    .filter((step) => step.title && step.detail && !quotesAnOption(step.title, options))
    .slice(0, MAX_STEPS);
  if (steps.length < MIN_STEPS) return null;
  return { title: scaffold.title, steps };
}

/**
 * The question in steps, or null when the exam should keep to the authored
 * scaffold: a guardrail tripped, or too little survived.
 *
 * Throws `GeminiNotConfigured` without a key and the provider's errors once its
 * retries are spent; the route treats every throw as "fall back".
 */
export async function scaffoldStepsFor(args: {
  board: Board;
  grade: Grade;
  subject: string;
  topic: string;
  subtopic: string;
  question: string;
  options: string[];
}): Promise<ScaffoldSteps | null> {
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
  if (screenInput(everythingIn.join('\n'), { surface: 'scaffold_steps' }).tripped) return null;

  const result = await generateJson({
    system: scaffoldStepsSystemPrompt(args.board, args.grade),
    user: scaffoldStepsHumanPrompt(input),
    schema: scaffoldStepsResponseSchema,
    responseJsonSchema: scaffoldStepsJsonSchema,
    maxOutputTokens: SCAFFOLD_STEPS_MAX_OUTPUT_TOKENS,
    thinkingLevel: ThinkingLevel.LOW,
    timeoutMs: SCAFFOLD_STEPS_TIMEOUT_MS,
    surface: 'scaffold_steps',
  });

  // Layer 2, over every field: one trip discards the lot.
  const everythingOut = [
    result.title,
    ...result.steps.flatMap((step) => [step.title, step.detail]),
  ].join('\n');
  if (screenOutput(everythingOut, { surface: 'scaffold_steps' }).tripped) return null;

  return stepsWithoutOptionQuotes(result, input.options);
}
