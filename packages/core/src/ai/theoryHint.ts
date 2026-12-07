import { z } from 'zod';
import type { Board, Grade } from '@cwy/config';
import {
  OpenRouterNotConfigured,
  generateJson,
  isOpenRouterConfigured,
} from './providers/openrouter';
import { theoryHintHumanPrompt, theoryHintSystemPrompt } from './prompts';
import { screenInput, screenOutput } from './guardrails';
import { quotesAnOption } from './videoHint';

export const THEORY_HINT_MAX_OUTPUT_TOKENS = 600;
const THEORY_HINT_TIMEOUT_MS = 15_000;

const QUESTION_CHARS = 1_200;
const OPTION_CHARS = 200;
const LABEL_CHARS = 120;
const MAX_OPTIONS = 6;
const MAX_POINTS = 3;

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

export function sentencesWithoutOptionQuotes(text: string, options: readonly string[]): string {
  return (text.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [])
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence && !quotesAnOption(sentence, options))
    .join(' ');
}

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

export async function theoryHintFor(args: {
  board: Board;
  grade: Grade;
  subject: string;
  topic: string;
  subtopic: string;
  question: string;
  options: string[];
}): Promise<TheoryHint | null> {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();

  const input = {
    subject: clamp(args.subject, LABEL_CHARS),
    topic: clamp(args.topic, LABEL_CHARS),
    subtopic: clamp(args.subtopic, LABEL_CHARS),
    question: clamp(args.question, QUESTION_CHARS),
    options: args.options.slice(0, MAX_OPTIONS).map((o) => clamp(o, OPTION_CHARS)),
  };
  if (!input.question) return null;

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
    reasoningEffort: 'low',
    timeoutMs: THEORY_HINT_TIMEOUT_MS,
    surface: 'theory_hint',
  });

  const everythingOut = [result.title, result.explanation, ...result.keyPoints].join('\n');
  if (screenOutput(everythingOut, { surface: 'theory_hint' }).tripped) return null;

  return withoutOptionQuotes(result, input.options);
}
