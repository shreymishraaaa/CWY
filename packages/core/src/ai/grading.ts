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
import {
  ANSWER_SCAN_MODEL,
  MIN_SCAN_CONFIDENCE,
  passesWrittenAnswer,
  scanPageLabels,
} from '@cwy/config/contracts';
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  MULTIMODAL_TIMEOUT_MS,
  generateJson,
  type AiMedia,
} from './providers/openrouter';
import { gradingHumanPrompt, gradingSystemPrompt, questionFigureLabels } from './prompts';
import { gradingResponseJsonSchema, gradingResultSchema } from './schemas';
import type { CommonErrorInput, GradingResult } from './schemas';
import { screenInput, screenOutput } from './guardrails';
import { INPUT_LIMITS, clamp } from './textguard';
import { containsDevanagari, routeDhruvaStub } from './lang';

export interface GradeArgs {
  /** The question the answer answers — a similar one at tries 2 and 3. */
  questionText: string;
  /** Its maximum: the AI's `partialMarks` are awarded out of it. */
  maxMarks: number;
  answerText: string;
  markingScheme: string;
  idealAnswer: string;
  commonErrors: CommonErrorInput[];
  board: Board;
  grade: Grade;
  attemptIndex: number;
  /** The answer's scanned pages, in order. None for a typed answer. */
  images?: AiMedia[];
  /**
   * The question's own pictures, as the student was shown them: attached ahead
   * of the answer, so a written answer about a figure is marked by a model that
   * can see the figure.
   */
  questionImages?: AiMedia[];
}

/** A question is a paragraph or two; a pasted wall of text is not a question. */
const QUESTION_TEXT_LIMIT = 4_000;

/**
 * Output room for each page past the first of a multi-page scan: its
 * transcript comes back in the same reply as the verdict, and a reply cut off
 * mid-transcript is no reply at all. A one-page scan keeps the default.
 */
export const TOKENS_PER_EXTRA_SCAN_PAGE = 1_536;

/**
 * A transcript's room: the typed-answer limit for one page, and as much again
 * as a page's share of the output for each page past the first, so the last
 * page of a long answer is shown to the student and teacher as it was read.
 */
export const TRANSCRIPT_CHARS_PER_EXTRA_SCAN_PAGE = 6_000;

export function transcriptLimit(pages: number): number {
  return INPUT_LIMITS.ocr + Math.max(0, pages - 1) * TRANSCRIPT_CHARS_PER_EXTRA_SCAN_PAGE;
}

/**
 * What the grader is told each attachment is, in the order they go: the
 * question's figures, then the answer's pages. A one-page answer is named
 * only when a figure goes before it.
 */
export function gradingImageLabels(figures: number, pages: number): string[] {
  const answer = figures > 0 && pages === 1 ? ['Page 1 of 1'] : scanPageLabels(pages);
  return [...questionFigureLabels(figures), ...answer];
}

/** The grader's output cap for an answer of `pages` scanned pages (0 for typed). */
export function gradingOutputTokens(pages: number): number {
  return DEFAULT_MAX_OUTPUT_TOKENS + Math.max(0, pages - 1) * TOKENS_PER_EXTRA_SCAN_PAGE;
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

/**
 * The shape every early return uses: no verdict, needs a human. A scan's
 * transcript survives — it is what the teacher marks against, and what the
 * student is shown was read.
 */
function toManualReview(
  errorFlags: string[],
  confidence = 0,
  scanConfidence: number | null = null,
  transcript = '',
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
    transcript,
  };
}

/** Marks held to 0…max, to the hundredth, as `marksForBin` rounds them. */
function boundedMarks(marks: number, maxMarks: number): number {
  const value = Number.isFinite(marks) ? marks : 0;
  return Math.round(Math.min(Math.max(value, 0), maxMarks) * 100) / 100;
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
  const pages = args.images?.length ?? 0;
  const figures = args.questionImages ?? [];
  // The question's figures first, then the answer's pages, each under its label.
  const attachments = [...figures, ...(args.images ?? [])];

  const result = await generateJson({
    system: gradingSystemPrompt(args.board, args.grade),
    user: gradingHumanPrompt({
      questionText: clamp(args.questionText, QUESTION_TEXT_LIMIT, { surface: 'grading' }),
      maxMarks: args.maxMarks,
      answerText,
      markingScheme: args.markingScheme,
      commonErrors: args.commonErrors,
      idealAnswer: args.idealAnswer,
      hintStrength: hintStrengthForAttempt(args.attemptIndex),
      hasImage,
      pages,
      figures: figures.length,
    }),
    schema: gradingResultSchema,
    responseJsonSchema: gradingResponseJsonSchema,
    images: attachments.length ? attachments : undefined,
    // Every page of a scan is named as it is attached, so the order the
    // student put them in is the order the grader reads them; and a figure of
    // the question is named as the question's, so it is never read as theirs.
    imageLabels: gradingImageLabels(figures.length, pages),
    // One reader for every answer copy, pinned in code (ANSWER_SCAN_MODEL). A
    // typed answer to a question with a figure goes to the default model, which
    // sees pictures too.
    model: hasImage ? ANSWER_SCAN_MODEL : undefined,
    timeoutMs: attachments.length ? MULTIMODAL_TIMEOUT_MS : undefined,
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
    maxOutputTokens: gradingOutputTokens(pages),
    surface: 'grading',
  });

  // What the model read in a scan. A typed answer has nothing to read: whatever
  // the model put here is dropped rather than shown as "what was read".
  const transcript = hasImage
    ? clamp(result.transcript.trim(), transcriptLimit(pages), { surface: 'grading' })
    : '';
  // Reading confidence is about a scan's handwriting. A typed answer has none,
  // whatever the model said looking at the question's figure.
  const scanConfidence = hasImage ? result.scanConfidence : null;

  // Enforce the reading threshold here even if the model supplies a verdict.
  // An omitted or malformed score cannot turn an unreadable scan into a grade.
  if (hasImage && (scanConfidence === null || scanConfidence < MIN_SCAN_CONFIDENCE)) {
    return toManualReview(['low_scan_confidence'], result.confidence, scanConfidence, transcript);
  }

  // Layer 1 for handwriting. A typed answer was screened before the call; the
  // words of a scan are only known now, and the same words must not fare
  // differently for being written by hand rather than typed.
  if (transcript && screenInput(transcript, { surface: 'grading' }).tripped) {
    return toManualReview(['guardrail_input'], result.confidence, scanConfidence, transcript);
  }

  // Layer 2. The response shape is already schema-validated, so this screens the
  // free-text fields it can still carry.
  const echoed = [...result.matchedKeywords, ...result.errorFlags, result.hint, transcript].join(
    ' ',
  );
  if (screenOutput(echoed, { surface: 'grading' }).tripped) {
    return toManualReview(['guardrail_output'], result.confidence, scanConfidence, transcript);
  }

  // The marks are what an AI-graded written answer earns (`scaledMarks`), so a
  // verdict and marks that contradict each other — right with nothing earned,
  // or wrong with everything — cannot both be believed. A teacher decides.
  const partialMarks = boundedMarks(result.partialMarks, args.maxMarks);
  if (
    args.maxMarks > 0 &&
    ((result.isCorrect === true && partialMarks === 0) ||
      (result.isCorrect === false && partialMarks >= args.maxMarks))
  ) {
    return toManualReview(['marks_inconsistent'], result.confidence, scanConfidence, transcript);
  }

  // Right is the pass mark's to say (`passesWrittenAnswer`), not the marker's
  // yes or no: 3 of 5 is below the pass mark whatever the model called it, and
  // 4 of 5 above it. A right answer carries no hint.
  const isCorrect =
    result.isCorrect === null || args.maxMarks <= 0
      ? result.isCorrect
      : passesWrittenAnswer(partialMarks, args.maxMarks);
  return {
    ...result,
    isCorrect,
    hint: isCorrect ? '' : result.hint,
    partialMarks,
    transcript,
    scanConfidence,
  };
}
