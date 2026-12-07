import type { Board, Grade } from '@cwy/config';
import { generateJson, type AiMedia } from './providers/openrouter';
import { doubtHumanPrompt, doubtSystemPrompt, doubtVisionSystemPrompt } from './prompts';
import {
  doubtResponseJsonSchema,
  doubtResponseSchema,
  doubtVisionResponseJsonSchema,
} from './schemas';
import type { DoubtResponse } from './schemas';
import { screenInput, screenOutput } from './guardrails';
import { INPUT_LIMITS, clamp } from './textguard';

export const REFUSAL_DOUBT =
  "I can't work through that as written. Please send just the question itself " +
  "— a photo of it, or the problem typed out — and I'll solve it step by step.";

function refusal(): DoubtResponse {
  return {
    problemText: '',
    steps: [],
    finalAnswer: REFUSAL_DOUBT,
    confidence: 0,
    manualReview: true,
  };
}

function screenDoubtOutput(answer: DoubtResponse): DoubtResponse {
  const combined = [answer.problemText, answer.finalAnswer, ...answer.steps].join(' ');
  if (screenOutput(combined, { surface: 'doubt' }).tripped) return refusal();
  return answer;
}

export async function solveTypedDoubt({
  problemText,
  board,
  grade,
}: {
  problemText: string;
  board: Board;
  grade: Grade;
}): Promise<DoubtResponse> {
  const problem = clamp(problemText.trim(), INPUT_LIMITS.ocr, { surface: 'doubt' });
  if (!problem) {
    return { ...refusal(), finalAnswer: 'No problem text provided.' };
  }

  if (screenInput(problem, { surface: 'doubt' }).tripped) return refusal();

  const result = await generateJson({
    system: doubtSystemPrompt(board, grade),
    user: doubtHumanPrompt(problem),
    schema: doubtResponseSchema,
    responseJsonSchema: doubtResponseJsonSchema,
    surface: 'doubt',
  });

  return screenDoubtOutput({ ...result, problemText: problem });
}

export async function solvePhotoDoubt({
  image,
  board,
  grade,
}: {
  image: AiMedia;
  board: Board;
  grade: Grade;
}): Promise<DoubtResponse> {
  const result = await generateJson({
    system: doubtVisionSystemPrompt(board, grade),
    user: 'Transcribe and solve the problem in this photo.',
    schema: doubtResponseSchema,
    responseJsonSchema: doubtVisionResponseJsonSchema,
    images: [image],
    surface: 'doubt',
  });

  return screenDoubtOutput(result);
}
