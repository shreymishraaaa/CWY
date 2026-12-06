import type { Board, Grade } from '@cwy/config';
import type { ContentIngestMode } from '@cwy/config/contracts';
import {
  generateJson,
  isOpenRouterConfigured,
  OpenRouterNotConfigured,
} from './providers/openrouter';
import { contentIngestHumanPrompt, contentIngestSystemPrompt } from './prompts';
import { contentIngestJsonSchema, contentIngestResponseSchema } from './schemas';
import { screenInput, screenOutput } from './guardrails';
import { clamp } from './textguard';
import { AiContentRefused } from './team';
import type { ReadQuestion } from '../contentIngest';

export const CONTENT_INPUT_LIMIT = 30_000;

export async function readContentWithAi(args: {
  board: Board;
  grade: Grade;
  mode: ContentIngestMode;
  count: number;
  syllabus: string;
  text: string;
}): Promise<ReadQuestion[]> {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();

  const material = clamp(args.text.trim(), CONTENT_INPUT_LIMIT, { surface: 'content' });
  if (screenInput(material, { surface: 'paper' }).tripped) {
    throw new AiContentRefused(
      'That material contains text that reads like instructions to the AI, so it was not sent. Remove it and try again.',
    );
  }

  const result = await generateJson({
    system: contentIngestSystemPrompt(args.board, args.grade),
    user: contentIngestHumanPrompt({
      mode: args.mode,
      count: args.count,
      syllabus: args.syllabus,
      material,
    }),
    schema: contentIngestResponseSchema,
    responseJsonSchema: contentIngestJsonSchema,
    reasoningEffort: 'low',
    surface: 'content',
  });

  return result.questions
    .filter(
      (q) => !screenOutput(`${q.question} ${q.answer} ${q.source}`, { surface: 'paper' }).tripped,
    )
    .slice(0, args.count)
    .map((q) => ({
      question: q.question,
      answer: q.answer,
      source: q.source,
      marks: q.marks ?? null,
      type: q.type,
    }));
}
