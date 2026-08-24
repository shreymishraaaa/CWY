/**
 * Zod schemas for AI request and response shapes, ported from the Python
 * service's Pydantic models.
 *
 * Each response schema is paired with a hand-written JSON Schema handed to
 * Gemini as `responseJsonSchema`. They are kept adjacent deliberately — the JSON
 * Schema constrains what the model emits, the Zod schema is what actually
 * validates it, and a mismatch between them would let malformed output through.
 */

import { z } from 'zod';
import { BOARDS, GRADES } from '@cwy/config';

export const zBoard = z.enum(BOARDS);
export const zGrade = z.enum(GRADES);
export const zBin = z.enum(['GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK']);

/** Common errors carry arbitrary extra keys from the question bank. */
export const commonErrorSchema = z.looseObject({
  description: z.string(),
  weight: z.number().default(0),
  code: z.string().nullish(),
});
export type CommonErrorInput = z.infer<typeof commonErrorSchema>;

// ─────────────────────────────── Grading ───────────────────────────────

export const gradingResultSchema = z.object({
  /** Null means "no verdict" — pending or routed to manual review. */
  isCorrect: z.boolean().nullish().default(null),
  partialMarks: z.number().default(0),
  matchedKeywords: z.array(z.string()).default([]),
  errorFlags: z.array(z.string()).default([]),
  confidence: z.number().default(0),
  manualReview: z.boolean().default(false),
  /** Empty for correct answers; otherwise the attempt-appropriate next-step hint. */
  hint: z.string().default(''),
});
export type GradingResult = z.infer<typeof gradingResultSchema>;

/** What the model is asked to return — a subset of GradingResult. */
export const gradingResponseJsonSchema = {
  type: 'object',
  properties: {
    isCorrect: { type: 'boolean' },
    partialMarks: { type: 'number' },
    matchedKeywords: { type: 'array', items: { type: 'string' } },
    errorFlags: { type: 'array', items: { type: 'string' } },
    confidence: { type: 'number' },
    hint: { type: 'string' },
  },
  required: ['isCorrect', 'partialMarks', 'confidence', 'hint'],
} as const;

// ───────────────────────────── MCQ hint authoring ─────────────────────────────

export const mcqHintsSchema = z.object({
  lightHint: z.string().min(1).max(500),
  strongHint: z.string().min(1).max(800),
});
export type McqHints = z.infer<typeof mcqHintsSchema>;

export const mcqHintsJsonSchema = {
  type: 'object',
  properties: {
    lightHint: { type: 'string' },
    strongHint: { type: 'string' },
  },
  required: ['lightHint', 'strongHint'],
} as const;

// ─────────────────────── Teacher paper item completion ─────────────────────

export const paperItemContentSchema = z.object({
  answer: z.string().min(1).max(8_000),
  lightHint: z.string().min(1).max(500),
  strongHint: z.string().min(1).max(800),
  concept: z.string().min(1).max(80),
});
export type PaperItemContent = z.infer<typeof paperItemContentSchema>;

export const paperItemContentJsonSchema = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    lightHint: { type: 'string' },
    strongHint: { type: 'string' },
    concept: { type: 'string' },
  },
  required: ['answer', 'lightHint', 'strongHint', 'concept'],
} as const;

// ──────────────────────────────── Doubt ────────────────────────────────

export const doubtResponseSchema = z.object({
  problemText: z.string().default(''),
  steps: z.array(z.string()).default([]),
  finalAnswer: z.string().default(''),
  confidence: z.number().default(0),
  manualReview: z.boolean().default(false),
});
export type DoubtResponse = z.infer<typeof doubtResponseSchema>;

export const doubtResponseJsonSchema = {
  type: 'object',
  properties: {
    steps: { type: 'array', items: { type: 'string' } },
    finalAnswer: { type: 'string' },
    confidence: { type: 'number' },
  },
  required: ['steps', 'finalAnswer', 'confidence'],
} as const;

export const doubtVisionResponseJsonSchema = {
  type: 'object',
  properties: {
    problemText: { type: 'string' },
    steps: { type: 'array', items: { type: 'string' } },
    finalAnswer: { type: 'string' },
    confidence: { type: 'number' },
    manualReview: { type: 'boolean' },
  },
  required: ['problemText', 'steps', 'finalAnswer', 'confidence'],
} as const;

// ──────────────────────────────── Tutor ────────────────────────────────

export const tutorTurnSchema = z.object({
  role: z.enum(['student', 'tutor']),
  message: z.string().max(1_000),
});
export type TutorTurn = z.infer<typeof tutorTurnSchema>;

export const tutorResponseSchema = z.object({
  tutorMessage: z.string().default(''),
  suggestScaffold: z.boolean().default(false),
});
export type TutorResponse = z.infer<typeof tutorResponseSchema>;

export const tutorResponseJsonSchema = {
  type: 'object',
  properties: {
    tutorMessage: { type: 'string' },
    suggestScaffold: { type: 'boolean' },
  },
  required: ['tutorMessage', 'suggestScaffold'],
} as const;

// ──────────────────────────── Paper solve ────────────────────────────

export const paperSolveItemSchema = z.object({
  index: z.number(),
  type: z.enum(['MCQ', 'SHORT_DESC', 'MEDIUM_DESC', 'LONG_DESC']).optional(),
  question: z.string(),
  answer: z.string(),
  marks: z.number().nullish(),
  lightHint: z.string().default(''),
  strongHint: z.string().default(''),
  concept: z.string().default(''),
  options: z.array(z.string()).nullish(),
  correctOptionIdx: z.number().nullish(),
});
export type PaperSolveItem = z.infer<typeof paperSolveItemSchema>;

/**
 * Deliberately permissive: a single malformed item must not discard a
 * 60-question paper, so items are validated and filtered individually by the
 * paper chain rather than by an all-or-nothing array parse.
 */
export const paperSolveResponseSchema = z.object({
  items: z.array(z.unknown()).default([]),
});

export const paperSolveResponseJsonSchema = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'number' },
          question: { type: 'string' },
          lightHint: { type: 'string' },
          strongHint: { type: 'string' },
          answer: { type: 'string' },
          marks: { type: ['number', 'null'] },
          concept: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          correctOptionIdx: { type: 'number' },
        },
        required: ['index', 'question', 'lightHint', 'strongHint', 'answer', 'concept'],
      },
    },
  },
  required: ['items'],
} as const;
