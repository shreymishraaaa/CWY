/**
 * Grading orchestration — the guardrail sandwich around a model call.
 *
 * Ported from the Python service's `_grade` flow. The order is load-bearing:
 *
 *   clamp → Layer 1 screen → Devanagari check → model → Layer 2 screen
 *
 * The clamp comes first because OCR of a dense scan can be pages of text, and an
 * oversized prompt is billed per input token whether or not the provider
 * degrades it. The Layer 1 screen comes before the model call so a hostile answer
 * costs nothing.
 *
 * A guardrail trip must NEVER fail the student. An answer that tries to instruct
 * the examiner still deserves a human look — and the attempt is now in the audit
 * log — so it routes to manual review rather than being marked wrong.
 */

import type { Board, Grade } from '@cwy/config';
import { generateJson } from './providers/gemini';
import { gradingHumanPrompt, gradingSystemPrompt } from './prompts';
import { gradingResponseJsonSchema, gradingResultSchema } from './schemas';
import type { CommonErrorInput, GradingResult } from './schemas';
import { screenInput, screenOutput } from './guardrails';
import { INPUT_LIMITS, clamp } from './textguard';
import { containsDevanagari, routeDhruvaStub } from './lang';

/** Below this, a scan is too illegible to grade and goes to a human. */
export const OCR_CONFIDENCE_FLOOR = 0.7;

export interface GradeArgs {
  answerText: string;
  markingScheme: string;
  idealAnswer: string;
  commonErrors: CommonErrorInput[];
  board: Board;
  grade: Grade;
}

/** The shape every early return uses: no verdict, needs a human. */
function toManualReview(errorFlags: string[], confidence = 0): GradingResult {
  return {
    isCorrect: null,
    partialMarks: 0,
    matchedKeywords: [],
    errorFlags,
    confidence,
    manualReview: true,
  };
}

export async function gradeAnswer(args: GradeArgs): Promise<GradingResult> {
  const answerText = clamp(args.answerText, INPUT_LIMITS.ocr, { surface: 'grading' });

  // Layer 1.
  if (screenInput(answerText, { surface: 'grading' }).tripped) {
    return toManualReview(['guardrail_input']);
  }

  // Hindi support: detect Devanagari and route to the AI4Bharat stub. The stub's
  // status becomes the error flag, so a Hindi answer is flagged for a human
  // rather than graded by an English-only prompt.
  if (containsDevanagari(answerText)) {
    const stub = routeDhruvaStub(answerText);
    return toManualReview([stub.status]);
  }

  const result = await generateJson({
    system: gradingSystemPrompt(args.board, args.grade),
    user: gradingHumanPrompt({
      answerText,
      markingScheme: args.markingScheme,
      commonErrors: args.commonErrors,
      idealAnswer: args.idealAnswer,
    }),
    schema: gradingResultSchema,
    responseJsonSchema: gradingResponseJsonSchema,
    temperature: 0,
    surface: 'grading',
  });

  // Layer 2. The response shape is already schema-validated, so this screens the
  // free-text fields it can still carry.
  const echoed = [...result.matchedKeywords, ...result.errorFlags].join(' ');
  if (screenOutput(echoed, { surface: 'grading' }).tripped) {
    return toManualReview(['guardrail_output']);
  }

  return result;
}
