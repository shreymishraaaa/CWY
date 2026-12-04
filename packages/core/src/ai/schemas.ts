/**
 * Zod schemas for AI request and response shapes, ported from the Python
 * service's Pydantic models.
 *
 * Each response schema is paired with a hand-written JSON Schema handed to
 * OpenRouter as `responseJsonSchema`. They are kept adjacent deliberately — the JSON
 * Schema constrains what the model emits, the Zod schema is what actually
 * validates it, and a mismatch between them would let malformed output through.
 */

import { z } from 'zod';
import type { PaperFigureRef } from '@cwy/config/contracts';
// One definition of a board or grade code, shared with every request contract.
export { zBoard, zGrade } from '@cwy/config/contracts';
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
  /** Null for typed answers or a missing/unusable scan-confidence response. */
  scanConfidence: z.number().min(0).max(1).nullable().catch(null).default(null),
  manualReview: z.boolean().default(false),
  /** Empty for correct answers; otherwise the attempt-appropriate next-step hint. */
  hint: z.string().default(''),
  /** A scanned answer's handwriting, copied out word for word; empty for a typed one. */
  transcript: z.string().catch('').default(''),
});
export type GradingResult = z.infer<typeof gradingResultSchema>;

/** What the model is asked to return — a subset of GradingResult. */
export const gradingResponseJsonSchema = {
  type: 'object',
  properties: {
    isCorrect: { type: ['boolean', 'null'] },
    partialMarks: { type: 'number' },
    matchedKeywords: { type: 'array', items: { type: 'string' } },
    errorFlags: { type: 'array', items: { type: 'string' } },
    confidence: { type: 'number' },
    scanConfidence: { type: ['number', 'null'], minimum: 0, maximum: 1 },
    manualReview: { type: 'boolean' },
    hint: { type: 'string' },
    transcript: { type: 'string' },
  },
  required: [
    'isCorrect',
    'partialMarks',
    'confidence',
    'scanConfidence',
    'manualReview',
    'hint',
    'transcript',
  ],
} as const;

// ─────────────────────────── Teacher TEAM drafting ───────────────────────────
//
// Every key is always present (empty when that part was not asked for), so the
// model has one shape to fill and the route one shape to merge. The caps match
// the editor's own field limits in `teacherPaperItemBody`, so a draft always
// saves.

export const teamDraftSchema = z.object({
  lightHint: z.string().max(500).default(''),
  strongHint: z.string().max(800).default(''),
  theory: z.string().max(400).default(''),
  workedSteps: z
    .array(z.object({ step: z.string().max(80), explanation: z.string().max(400) }))
    .max(10)
    .default([]),
  answer: z.string().max(8_000).default(''),
  markingScheme: z
    .array(z.object({ step: z.string().max(300), marks: z.number().min(0).max(100) }))
    .max(20)
    .default([]),
  mistakes: z.array(z.string().max(300)).max(5).default([]),
});
export type TeamDraftResponse = z.infer<typeof teamDraftSchema>;

export const teamDraftJsonSchema = {
  type: 'object',
  properties: {
    lightHint: { type: 'string' },
    strongHint: { type: 'string' },
    theory: { type: 'string' },
    workedSteps: {
      type: 'array',
      items: {
        type: 'object',
        properties: { step: { type: 'string' }, explanation: { type: 'string' } },
        required: ['step', 'explanation'],
      },
    },
    answer: { type: 'string' },
    markingScheme: {
      type: 'array',
      items: {
        type: 'object',
        properties: { step: { type: 'string' }, marks: { type: 'number' } },
        required: ['step', 'marks'],
      },
    },
    mistakes: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'lightHint',
    'strongHint',
    'theory',
    'workedSteps',
    'answer',
    'markingScheme',
    'mistakes',
  ],
} as const;

// ─────────────────────── Teacher content → questions ───────────────────────

export const contentIngestResponseSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().min(1).max(4_000),
        answer: z.string().max(8_000).default(''),
        source: z.string().max(400).default(''),
        marks: z.number().min(0.5).max(20).nullish(),
        type: z.enum(['SHORT_DESC', 'MEDIUM_DESC', 'LONG_DESC']).catch('SHORT_DESC'),
      }),
    )
    .max(24)
    .default([]),
});
export type ContentIngestResponse = z.infer<typeof contentIngestResponseSchema>;

export const contentIngestJsonSchema = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          answer: { type: 'string' },
          source: { type: 'string' },
          marks: { type: 'number' },
          type: { type: 'string', enum: ['SHORT_DESC', 'MEDIUM_DESC', 'LONG_DESC'] },
        },
        required: ['question', 'answer', 'source', 'marks', 'type'],
      },
    },
  },
  required: ['questions'],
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

/**
 * The tutor runs on OpenAI Structured Outputs in strict mode, which rejects a
 * schema unless every property is required and `additionalProperties` is false.
 */
export const tutorResponseJsonSchema = {
  type: 'object',
  properties: {
    tutorMessage: { type: 'string' },
    suggestScaffold: { type: 'boolean' },
  },
  required: ['tutorMessage', 'suggestScaffold'],
  additionalProperties: false,
};

/**
 * The Pink-card tutor's reply: the same, and whether the student's latest
 * message was about something other than the question. The server, not the
 * model's wording, decides what an off-topic message gets (`tutorReply`).
 */
export const pinkTutorResponseSchema = tutorResponseSchema.extend({
  offTopic: z.boolean().default(false),
});
export type PinkTutorResponse = z.infer<typeof pinkTutorResponseSchema>;

export const pinkTutorResponseJsonSchema = {
  type: 'object',
  properties: {
    tutorMessage: { type: 'string' },
    suggestScaffold: { type: 'boolean' },
    offTopic: { type: 'boolean' },
  },
  required: ['tutorMessage', 'suggestScaffold', 'offTopic'],
  additionalProperties: false,
};

// ──────────────────────────── Paper solve ────────────────────────────

/**
 * A question's figures as a model reports them — read loosely: a malformed
 * figure is a picture the teacher adds by hand, never a failed paper, and
 * `figuresForRow` keeps only the well-formed boxes. Shared by the paper reader
 * and the figure finder, with the JSON Schema that asks for them.
 */
const figuresSchema = z
  .array(
    z.object({
      page: z.number(),
      box: z.array(z.number()),
      option: z.number().nullish(),
    }),
  )
  .catch([])
  .default([]);

const figuresJsonSchema = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    properties: {
      page: { type: 'integer' },
      box: { type: 'array', items: { type: 'integer' } },
      // Which choice the picture is; null for the question's own figure.
      option: { type: ['integer', 'null'] },
    },
    required: ['page', 'box', 'option'],
  },
} as const;

export const paperSolveItemSchema = z.object({
  index: z.number(),
  type: z.enum(['MCQ', 'SHORT_DESC', 'MEDIUM_DESC', 'LONG_DESC']).optional(),
  question: z.string(),
  answer: z.string(),
  marks: z.number().nullish(),
  lightHint: z.string().default(''),
  strongHint: z.string().default(''),
  explanation: z.string().default(''),
  concept: z.string().default(''),
  options: z.array(z.string()).nullish(),
  correctOptionIdx: z.number().nullish(),
  /**
   * Where the question's figures are printed, for the worker to cut out. Read
   * loosely — `normalizePaperItem` keeps only the well-formed boxes — because a
   * malformed figure is a picture the teacher adds by hand, never a failed paper.
   */
  figures: figuresSchema,
});
// The figures as `normalizePaperItem` leaves them: real boxes, four corners each.
export type PaperSolveItem = Omit<z.infer<typeof paperSolveItemSchema>, 'figures'> & {
  figures: PaperFigureRef[];
};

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
  additionalProperties: false,
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          index: { type: 'number' },
          question: { type: 'string' },
          lightHint: { type: 'string' },
          strongHint: { type: 'string' },
          answer: { type: 'string' },
          explanation: { type: 'string' },
          marks: { type: ['number', 'null'] },
          concept: { type: 'string' },
          // OpenRouter's Gemini schema path dropped optional MCQ fields in live
          // PDF tests. Require every field, using null for non-MCQ questions.
          options: { type: ['array', 'null'], items: { type: 'string' } },
          correctOptionIdx: { type: ['integer', 'null'] },
          // Required for the same reason; an empty list when there is none.
          figures: figuresJsonSchema,
        },
        required: [
          'index',
          'question',
          'lightHint',
          'strongHint',
          'answer',
          'explanation',
          'marks',
          'concept',
          'options',
          'correctOptionIdx',
          'figures',
        ],
      },
    },
  },
  required: ['items'],
} as const;

// ─────────────────────── Figures of a paper already read ───────────────────────

export const figureFindResponseSchema = z.object({
  items: z
    .array(z.object({ index: z.number(), figures: figuresSchema }))
    .catch([])
    .default([]),
});
export type FigureFindResponse = z.infer<typeof figureFindResponseSchema>;

export const figureFindJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { index: { type: 'integer' }, figures: figuresJsonSchema },
        required: ['index', 'figures'],
      },
    },
  },
  required: ['items'],
} as const;

// ─────────────────────────── Handwriting reader ───────────────────────────

/**
 * A score outside 0–1, or none, is no score at all rather than a clamped one —
 * the same reading of a self-reported confidence as `scanConfidence`'s.
 */
export const handwritingReadingSchema = z.object({
  text: z.string().default(''),
  confidence: z.number().min(0).max(1).nullable().catch(null).default(null),
});
export type HandwritingReadingResponse = z.infer<typeof handwritingReadingSchema>;

export const handwritingReadingJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string' },
    confidence: { type: 'number' },
  },
  required: ['text', 'confidence'],
} as const;
