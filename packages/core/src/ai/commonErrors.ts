/**
 * Practice-topic common errors — the model call.
 *
 * Batch, not interactive: the nightly `common-errors` job calls this once per
 * (school, topic) that has new practice data. Which questions go in, how they
 * are clamped, and how the answer is turned into counted, stored errors are
 * pure rules in `../commonErrors.ts`; this file is only the bounded call.
 *
 * Bounded per rule 8: the caller clamps every string and caps the question
 * count before the prompt is built, the output is capped, the provider's retry
 * ladder is finite and never retries a quota error, and both guardrail layers
 * run. Layer 1 is applied PER QUESTION, like the paper surface's Layer 2, so
 * one poisoned question drops out instead of discarding the topic's summary.
 */

import { z } from 'zod';
import { env, type Board, type Grade } from '@cwy/config';
import {
  OpenRouterNotConfigured,
  generateJson,
  isOpenRouterConfigured,
} from './providers/openrouter';
import {
  commonErrorsHumanPrompt,
  commonErrorsSystemPrompt,
  type CommonErrorsPromptQuestion,
} from './prompts';
import { screenInput, screenOutput } from './guardrails';

/** Five short errors fit comfortably; a runaway response is cut, not billed. */
export const COMMON_ERRORS_MAX_OUTPUT_TOKENS = 2_048;

// The JSON Schema constrains what the model emits; the Zod schema is what
// actually validates it. Kept adjacent so the two cannot drift apart.
export const commonErrorsResponseSchema = z.object({
  errors: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(120),
        misconception: z.string().trim().min(1).max(400),
        howToAvoid: z.string().trim().min(1).max(400),
        seenOn: z
          .array(z.object({ question: z.string().max(10), option: z.number().int() }))
          .max(40)
          .default([]),
      }),
    )
    .max(8)
    .default([]),
});
export type CommonErrorsResponse = z.infer<typeof commonErrorsResponseSchema>;

export const commonErrorsJsonSchema = {
  type: 'object',
  properties: {
    errors: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          misconception: { type: 'string' },
          howToAvoid: { type: 'string' },
          seenOn: {
            type: 'array',
            items: {
              type: 'object',
              properties: { question: { type: 'string' }, option: { type: 'integer' } },
              required: ['question', 'option'],
            },
          },
        },
        required: ['title', 'misconception', 'howToAvoid', 'seenOn'],
      },
    },
  },
  required: ['errors'],
} as const;

/** Every string in a question, as Layer 1 sees it. */
function questionText(q: CommonErrorsPromptQuestion): string {
  return [q.text, ...q.options, ...q.authoredErrors].join('\n');
}

export type CommonErrorsAiOutcome =
  | { status: 'ok'; errors: CommonErrorsResponse['errors']; model: string; sent: string[] }
  /** Every question tripped Layer 1, or none was left to send. */
  | { status: 'no_input' }
  /** Layer 2 tripped. Nothing from this response may be stored. */
  | { status: 'refused' };

/**
 * Ask the model for the misconceptions behind a topic's wrong choices.
 *
 * Throws `OpenRouterNotConfigured` without a key, `OpenRouterQuotaExhausted` when the
 * gateway credit or quota is spent, and the provider's last error once its retries are
 * exhausted — the job decides which of those are worth a BullMQ retry.
 */
export async function summariseCommonErrors(args: {
  board: Board;
  grade: Grade;
  topic: string;
  questions: CommonErrorsPromptQuestion[];
}): Promise<CommonErrorsAiOutcome> {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();

  // Layer 1, per question.
  const questions = args.questions.filter(
    (q) => !screenInput(questionText(q), { surface: 'common_errors' }).tripped,
  );
  if (questions.length === 0 || screenInput(args.topic, { surface: 'common_errors' }).tripped) {
    return { status: 'no_input' };
  }

  const result = await generateJson({
    system: commonErrorsSystemPrompt(args.board, args.grade),
    user: commonErrorsHumanPrompt({ topic: args.topic, questions }),
    schema: commonErrorsResponseSchema,
    responseJsonSchema: commonErrorsJsonSchema,
    maxOutputTokens: COMMON_ERRORS_MAX_OUTPUT_TOKENS,
    reasoningEffort: 'low',
    surface: 'common_errors',
  });

  // Layer 2, over everything that could be stored. One trip discards the
  // whole response: these are a handful of sentences, and a model that leaked
  // anywhere in them is not one to trust for the rest.
  const everything = result.errors
    .flatMap((e) => [e.title, e.misconception, e.howToAvoid])
    .join(' ');
  if (screenOutput(everything, { surface: 'common_errors' }).tripped) return { status: 'refused' };

  return {
    status: 'ok',
    errors: result.errors,
    model: env.OPENROUTER_MODEL,
    sent: questions.map((q) => q.ref),
  };
}
