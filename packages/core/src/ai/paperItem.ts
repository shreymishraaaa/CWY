/**
 * Text-only completion for a teacher's manual paper row.
 *
 * PDF uploads use the multimodal paper solver. Manual rows need the same answer
 * and hint contract without sending a synthetic document through that path, so
 * this small surface reuses the shared hint ladder and guardrails.
 */

import type { Board, Grade } from '@cwy/config';
import { generateJson, ThinkingLevel } from './providers/gemini';
import { paperItemContentHumanPrompt, paperItemContentSystemPrompt } from './prompts';
import {
  paperItemContentJsonSchema,
  paperItemContentSchema,
  type PaperItemContent,
} from './schemas';
import { screenInput, screenOutput } from './guardrails';
import { clamp, INPUT_LIMITS } from './textguard';

export async function generatePaperItemContent(args: {
  board: Board;
  grade: Grade;
  question: string;
  options?: string[] | null;
  correctOptionIdx?: number | null;
}): Promise<PaperItemContent> {
  const question = clamp(args.question.trim(), INPUT_LIMITS.paper, { surface: 'paper' });
  const options = (args.options ?? []).map((option) => option.trim()).filter(Boolean);
  const inputText = [question, ...options].join('\n');
  if (screenInput(inputText, { surface: 'paper' }).tripped) {
    throw new Error('The question content could not be used to generate AI content.');
  }

  const result = await generateJson({
    system: paperItemContentSystemPrompt(args.board, args.grade),
    user: paperItemContentHumanPrompt({
      board: args.board,
      grade: args.grade,
      question,
      options: options.length ? options : null,
      correctOptionIdx: args.correctOptionIdx,
    }),
    schema: paperItemContentSchema,
    responseJsonSchema: paperItemContentJsonSchema,
    thinkingLevel: ThinkingLevel.LOW,
    surface: 'paper',
  });

  if (
    screenOutput(`${result.answer} ${result.lightHint} ${result.strongHint} ${result.concept}`, {
      surface: 'paper',
    }).tripped
  ) {
    throw new Error('The generated AI content could not be safely saved.');
  }

  return result;
}
