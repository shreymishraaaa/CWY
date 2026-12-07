import { z } from 'zod';
import type { Board, Grade } from '@cwy/config';
import { gradeLabel } from '@cwy/config';
import {
  OpenRouterNotConfigured,
  generateJson,
  isOpenRouterConfigured,
} from './providers/openrouter';
import { videoHintHumanPrompt, videoHintSystemPrompt } from './prompts';
import { screenInput, screenOutput } from './guardrails';

export const VIDEO_HINT_MAX_OUTPUT_TOKENS = 256;
const VIDEO_HINT_TIMEOUT_MS = 10_000;

const QUESTION_CHARS = 1_200;
const OPTION_CHARS = 200;
const LABEL_CHARS = 120;
const MAX_OPTIONS = 6;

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

const fold = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[$\\{}()[\],.;:!?'"`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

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
  focus: string;
}

export async function videoHintFor(args: {
  board: Board;
  grade: Grade;
  subject: string;
  topic: string;
  subtopic: string;
  question: string;
  options: string[];
  chosen: number;
}): Promise<VideoHint | null> {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();

  const input = {
    subject: clamp(args.subject, LABEL_CHARS),
    topic: clamp(args.topic, LABEL_CHARS),
    subtopic: clamp(args.subtopic, LABEL_CHARS),
    question: clamp(args.question, QUESTION_CHARS),
    options: args.options.slice(0, MAX_OPTIONS).map((o) => clamp(o, OPTION_CHARS)),
    chosen: args.chosen,
  };
  if (input.chosen < 0 || input.chosen >= input.options.length) return null;

  const everythingIn = [
    input.subject,
    input.topic,
    input.subtopic,
    input.question,
    ...input.options,
  ];
  if (screenInput(everythingIn.join('\n'), { surface: 'video_hint' }).tripped) return null;

  const result = await generateJson({
    system: videoHintSystemPrompt(args.board, args.grade),
    user: videoHintHumanPrompt(input),
    schema: videoHintResponseSchema,
    responseJsonSchema: videoHintJsonSchema,
    maxOutputTokens: VIDEO_HINT_MAX_OUTPUT_TOKENS,
    reasoningEffort: 'low',
    timeoutMs: VIDEO_HINT_TIMEOUT_MS,
    surface: 'video_hint',
  });

  if (screenOutput(`${result.query}\n${result.focus}`, { surface: 'video_hint' }).tripped) {
    return null;
  }

  const prefix = `${args.board} Class ${gradeLabel(args.grade)}`;
  const queryBody = result.query.toLowerCase().startsWith(prefix.toLowerCase())
    ? result.query.slice(prefix.length)
    : result.query;
  if (quotesAnOption(queryBody, input.options)) return null;

  const focus = quotesAnOption(result.focus, input.options) ? '' : result.focus;
  return { query: result.query, focus };
}
