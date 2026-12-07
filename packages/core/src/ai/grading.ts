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
  questionText: string;
  maxMarks: number;
  answerText: string;
  markingScheme: string;
  idealAnswer: string;
  commonErrors: CommonErrorInput[];
  board: Board;
  grade: Grade;
  attemptIndex: number;
  images?: AiMedia[];
  questionImages?: AiMedia[];
}

const QUESTION_TEXT_LIMIT = 4_000;

export const TOKENS_PER_EXTRA_SCAN_PAGE = 1_536;

export const TRANSCRIPT_CHARS_PER_EXTRA_SCAN_PAGE = 6_000;

export function transcriptLimit(pages: number): number {
  return INPUT_LIMITS.ocr + Math.max(0, pages - 1) * TRANSCRIPT_CHARS_PER_EXTRA_SCAN_PAGE;
}

export function gradingImageLabels(figures: number, pages: number): string[] {
  const answer = figures > 0 && pages === 1 ? ['Page 1 of 1'] : scanPageLabels(pages);
  return [...questionFigureLabels(figures), ...answer];
}

export function gradingOutputTokens(pages: number): number {
  return DEFAULT_MAX_OUTPUT_TOKENS + Math.max(0, pages - 1) * TOKENS_PER_EXTRA_SCAN_PAGE;
}

function hintStrengthForAttempt(attemptIndex: number): 'LIGHT' | 'STRONG' | 'NONE' {
  if (attemptIndex === 1) return 'LIGHT';
  if (attemptIndex === 2) return 'STRONG';
  return 'NONE';
}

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

function boundedMarks(marks: number, maxMarks: number): number {
  const value = Number.isFinite(marks) ? marks : 0;
  return Math.round(Math.min(Math.max(value, 0), maxMarks) * 100) / 100;
}

export async function gradeAnswer(args: GradeArgs): Promise<GradingResult> {
  const answerText = clamp(args.answerText, INPUT_LIMITS.ocr, { surface: 'grading' });

  if (screenInput(answerText, { surface: 'grading' }).tripped) {
    return toManualReview(['guardrail_input']);
  }

  if (containsDevanagari(answerText)) {
    const stub = routeDhruvaStub(answerText);
    return toManualReview([stub.status]);
  }

  const hasImage = Boolean(args.images?.length);
  const pages = args.images?.length ?? 0;
  const figures = args.questionImages ?? [];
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
    imageLabels: gradingImageLabels(figures.length, pages),
    model: hasImage ? ANSWER_SCAN_MODEL : undefined,
    timeoutMs: attachments.length ? MULTIMODAL_TIMEOUT_MS : undefined,
    reasoningEffort: 'low',
    maxOutputTokens: gradingOutputTokens(pages),
    surface: 'grading',
  });

  const transcript = hasImage
    ? clamp(result.transcript.trim(), transcriptLimit(pages), { surface: 'grading' })
    : '';
  const scanConfidence = hasImage ? result.scanConfidence : null;

  if (hasImage && (scanConfidence === null || scanConfidence < MIN_SCAN_CONFIDENCE)) {
    return toManualReview(['low_scan_confidence'], result.confidence, scanConfidence, transcript);
  }

  if (transcript && screenInput(transcript, { surface: 'grading' }).tripped) {
    return toManualReview(['guardrail_input'], result.confidence, scanConfidence, transcript);
  }

  const echoed = [...result.matchedKeywords, ...result.errorFlags, result.hint, transcript].join(
    ' ',
  );
  if (screenOutput(echoed, { surface: 'grading' }).tripped) {
    return toManualReview(['guardrail_output'], result.confidence, scanConfidence, transcript);
  }

  const partialMarks = boundedMarks(result.partialMarks, args.maxMarks);
  if (
    args.maxMarks > 0 &&
    ((result.isCorrect === true && partialMarks === 0) ||
      (result.isCorrect === false && partialMarks >= args.maxMarks))
  ) {
    return toManualReview(['marks_inconsistent'], result.confidence, scanConfidence, transcript);
  }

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
