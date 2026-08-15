/**
 * Photo-a-doubt solver.
 *
 * Unlike the Socratic tutor, which never reveals the answer, the student
 * explicitly asked for the full walkthrough here, so it is provided.
 *
 * Two paths, now on one provider. A typed problem goes through the text prompt;
 * a photo goes to the multimodal prompt and is read directly rather than
 * OCR'd-then-solved. In the old stack the photo path was the single sanctioned
 * exception to the Gemini-only policy (it called GPT-4o for vision) — Gemini
 * being natively multimodal removed the exception.
 *
 * Note the guardrail asymmetry: the photo path has no screenable Layer-1 text,
 * because an injection would be written *inside the image*, which is exactly why
 * the Layer-2 output screen matters most there.
 */

import type { Board, Grade } from '@cwy/config';
import { generateJson, type GeminiImage } from './providers/gemini';
import { doubtHumanPrompt, doubtSystemPrompt, doubtVisionSystemPrompt } from './prompts';
import {
  doubtResponseJsonSchema,
  doubtResponseSchema,
  doubtVisionResponseJsonSchema,
} from './schemas';
import type { DoubtResponse } from './schemas';
import { screenInput, screenOutput } from './guardrails';
import { INPUT_LIMITS, clamp } from './textguard';

/**
 * What a student sees when a guardrail trips. Deliberately non-specific: an
 * attacker learns nothing about which rule fired, while a legitimate user (a
 * rare false positive) still gets an actionable next step.
 */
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

/** Layer 2 for both paths. */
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

  // Layer 1 — refuse before paying for the call.
  if (screenInput(problem, { surface: 'doubt' }).tripped) return refusal();

  const result = await generateJson({
    system: doubtSystemPrompt(board, grade),
    user: doubtHumanPrompt(problem),
    schema: doubtResponseSchema,
    responseJsonSchema: doubtResponseJsonSchema,
    temperature: 0,
    surface: 'doubt',
  });

  // The text path knows the problem statement already; the model is not asked
  // to echo it back.
  return screenDoubtOutput({ ...result, problemText: problem });
}

export async function solvePhotoDoubt({
  image,
  board,
  grade,
}: {
  image: GeminiImage;
  board: Board;
  grade: Grade;
}): Promise<DoubtResponse> {
  const result = await generateJson({
    system: doubtVisionSystemPrompt(board, grade),
    user: 'Transcribe and solve the problem in this photo.',
    schema: doubtResponseSchema,
    responseJsonSchema: doubtVisionResponseJsonSchema,
    temperature: 0,
    images: [image],
    surface: 'doubt',
  });

  return screenDoubtOutput(result);
}
