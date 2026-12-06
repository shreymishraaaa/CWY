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

export const COMMON_ERRORS_MAX_OUTPUT_TOKENS = 2_048;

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

function questionText(q: CommonErrorsPromptQuestion): string {
  return [q.text, ...q.options, ...q.authoredErrors].join('\n');
}

export type CommonErrorsAiOutcome =
  | { status: 'ok'; errors: CommonErrorsResponse['errors']; model: string; sent: string[] }
  | { status: 'no_input' }
  | { status: 'refused' };

export async function summariseCommonErrors(args: {
  board: Board;
  grade: Grade;
  topic: string;
  questions: CommonErrorsPromptQuestion[];
}): Promise<CommonErrorsAiOutcome> {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();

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
