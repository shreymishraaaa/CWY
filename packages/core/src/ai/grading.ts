/**
 * Grading orchestration — the guardrail sandwich around a model call.
 *
 * Ported from the Python service's `_grade` flow. The order is load-bearing:
 *
 *   clamp → Layer 1 screen → Devanagari check → multimodal model → Layer 2 screen
 *
 * The clamp comes first because a dense typed answer can be pages of text, and an
 * oversized prompt is billed per input token whether or not the provider
 * degrades it. The Layer 1 screen comes before the model call so a hostile answer
 * costs nothing.
 *
 * A guardrail trip must NEVER fail the student. An answer that tries to instruct
 * the examiner still deserves a human look — and the attempt is now in the audit
 * log — so it routes to manual review rather than being marked wrong.
 */

import { type Board, type Grade } from '@cwy/config';
import { ANSWER_SCAN_MODEL, MIN_SCAN_CONFIDENCE } from '@cwy/config/contracts';
import { MULTIMODAL_TIMEOUT_MS, generateJson, type AiMedia } from './providers/openrouter';
import { gradingHumanPrompt, gradingSystemPrompt } from './prompts';
import { gradingResponseJsonSchema, gradingResultSchema } from './schemas';
import type { CommonErrorInput, GradingResult } from './schemas';
import { screenInput, screenOutput } from './guardrails';
import { INPUT_LIMITS, clamp } from './textguard';
import { containsDevanagari, routeDhruvaStub } from './lang';

export interface GradeArgs {
  answerText: string;
  markingScheme: string;
  idealAnswer: string;
  commonErrors: CommonErrorInput[];
  board: Board;
  grade: Grade;
  attemptIndex: number;
  images?: AiMedia[];
}

/**
 * Which rung of the three-attempt ladder this call is on.
 *
 * Attempt 1 wrong unlocks the light hint, attempt 2 wrong unlocks the strong
 * one, and attempt 3 is terminal — the answer is revealed, so a hint would be
 * noise. Named because the mapping is the ladder, not an implementation detail
 * of the prompt.
 */
function hintStrengthForAttempt(attemptIndex: number): 'LIGHT' | 'STRONG' | 'NONE' {
  if (attemptIndex === 1) return 'LIGHT';
  if (attemptIndex === 2) return 'STRONG';
  return 'NONE';
}

/** The shape every early return uses: no verdict, needs a human. */
function toManualReview(
  errorFlags: string[],
  confidence = 0,
  scanConfidence: number | null = null,
): GradingResult {
  return {
    isCorrect: null,
    partialMarks: 0,
    matchedKeywords: [],
    errorFlags,
    confidence,
    scanConfidence,
    manualReview: true,
    hint: '',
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

  const hasImage = Boolean(args.images?.length);

  const result = await generateJson({
    system: gradingSystemPrompt(args.board, args.grade),
    user: gradingHumanPrompt({
      answerText,
      markingScheme: args.markingScheme,
      commonErrors: args.commonErrors,
      idealAnswer: args.idealAnswer,
      hintStrength: hintStrengthForAttempt(args.attemptIndex),
      hasImage,
    }),
    schema: gradingResultSchema,
    responseJsonSchema: gradingResponseJsonSchema,
    images: args.images,
    // One reader for every answer copy, pinned in code (ANSWER_SCAN_MODEL).
    model: hasImage ? ANSWER_SCAN_MODEL : undefined,
    timeoutMs: hasImage ? MULTIMODAL_TIMEOUT_MS : undefined,
    // A student is watching a spinner for this call, and the task is closed-book:
    // compare an answer against a marking scheme that is already in the prompt.
    // LOW keeps that comparison intact while cutting the model's default thinking
    // budget, which dominated wall-clock time.
    //
    // Scans were briefly left at the model default, on the theory that reading
    // handwriting deserved the extra thinking. Measured, that cost 58s against
    // ~2s for a typed answer on the same question — three rungs of the ladder
    // would be three minutes of spinner. Thinking budget is not what resolves a
    // smudged character anyway; image resolution is. Same level for both.
    reasoningEffort: 'low',
    surface: 'grading',
  });

  // Enforce the reading threshold here even if the model supplies a verdict.
  // An omitted or malformed score cannot turn an unreadable scan into a grade.
  if (hasImage && (result.scanConfidence === null || result.scanConfidence < MIN_SCAN_CONFIDENCE)) {
    return toManualReview(['low_scan_confidence'], result.confidence, result.scanConfidence);
  }

  // Layer 2. The response shape is already schema-validated, so this screens the
  // free-text fields it can still carry.
  const echoed = [...result.matchedKeywords, ...result.errorFlags, result.hint].join(' ');
  if (screenOutput(echoed, { surface: 'grading' }).tripped) {
    return toManualReview(['guardrail_output'], result.confidence, result.scanConfidence);
  }

  return result;
}
