/**
 * Hint backfill for a published MCQ that has none.
 *
 * The paper solver authors both hints at upload time, so this covers only the
 * gap: questions that predate the progressive ladder, or an item the teacher
 * cleared by hand. The prompt lives in `./prompts` with every other system
 * prompt, sharing one definition of light vs strong.
 */

import type { Board, Grade } from '@cwy/config';
import { generateJson } from './providers/gemini';
import { mcqHintsHumanPrompt, mcqHintsSystemPrompt } from './prompts';
import { screenInput, screenOutput } from './guardrails';
import { mcqHintsJsonSchema, mcqHintsSchema, type McqHints } from './schemas';

export async function generateMcqHints(args: {
  prompt: string;
  options: string[];
  correctOptionIdx: number;
  board: Board;
  grade: Grade;
}): Promise<McqHints> {
  // Layer 1. The question text is teacher-supplied, so it is screened like any
  // other semi-trusted input before it reaches the model.
  if (screenInput(`${args.prompt}\n${args.options.join('\n')}`, { surface: 'paper' }).tripped) {
    throw new Error('The question content could not be used to generate hints.');
  }

  const result = await generateJson({
    system: mcqHintsSystemPrompt(),
    user: mcqHintsHumanPrompt(args),
    schema: mcqHintsSchema,
    responseJsonSchema: mcqHintsJsonSchema,
    surface: 'paper',
  });

  // Layer 2. Unlike the paper solver, there is no per-item placeholder to fall
  // back to here — a hint that trips the screen is simply not saved.
  if (screenOutput(`${result.lightHint} ${result.strongHint}`, { surface: 'paper' }).tripped) {
    throw new Error('The generated hints could not be safely saved.');
  }
  return result;
}
