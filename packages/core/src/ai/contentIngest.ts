/**
 * "From your content" — Gemini reads a teacher's pasted material into
 * candidate questions. See `../contentIngest.ts` for the modes and for the
 * plain reading the route falls back to when AI is unavailable.
 *
 * Bounded like every surface: the material is clamped before the prompt is
 * built, the count is capped in the prompt AND after the response, and the
 * output cap is the default. Layer 1 rejects hostile material outright (the
 * paper surface's rule — a teacher pasted it, and there is no student to
 * protect by degrading); Layer 2 runs per question, so one poisoned line drops
 * that question rather than the whole reading.
 */

import type { Board, Grade } from '@cwy/config';
import type { ContentIngestMode } from '@cwy/config/contracts';
import {
  generateJson,
  isGeminiConfigured,
  GeminiNotConfigured,
  ThinkingLevel,
} from './providers/gemini';
import { contentIngestHumanPrompt, contentIngestSystemPrompt } from './prompts';
import { contentIngestJsonSchema, contentIngestResponseSchema } from './schemas';
import { screenInput, screenOutput } from './guardrails';
import { clamp } from './textguard';
import { AiContentRefused } from './team';
import type { ReadQuestion } from '../contentIngest';

/** A chapter's worth of notes, not a book. Matches `contentIngestBody`. */
export const CONTENT_INPUT_LIMIT = 30_000;

export async function readContentWithAi(args: {
  board: Board;
  grade: Grade;
  mode: ContentIngestMode;
  count: number;
  /** Subject, and the topic when the teacher named one. */
  syllabus: string;
  text: string;
}): Promise<ReadQuestion[]> {
  if (!isGeminiConfigured()) throw new GeminiNotConfigured();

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
    thinkingLevel: ThinkingLevel.LOW,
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
