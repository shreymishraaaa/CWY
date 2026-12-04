import { z } from 'zod';
import { teacherPaperItemBody, zBoard, zGrade } from './api';
import type { Board, CustomPaperItem, CustomPaperStatus, Grade } from './domain';

export const zExamYear = z
  .number({ error: 'Give the year of the exam.' })
  .int()
  .min(1990, { error: 'Give the year of the exam.' })
  .max(2100, { error: 'Give the year of the exam.' });

export const CUSTOM_PAPER_KINDS = ['PAPER', 'BANK'] as const;
export type CustomPaperKind = (typeof CUSTOM_PAPER_KINDS)[number];

export const MAX_DRAFT_ROWS = 60;

export const platformPaperDraftBody = z.object({
  title: z.string().trim().min(1).max(200),
  subjectId: z.string().min(1),
  kind: z.enum(CUSTOM_PAPER_KINDS).default('PAPER'),
  examYear: zExamYear.optional(),
});

function withYearForPaper(
  body: { kind: CustomPaperKind; examYear?: number },
  ctx: z.RefinementCtx,
): void {
  if (body.kind === 'PAPER' && body.examYear === undefined) {
    ctx.addIssue({ code: 'custom', path: ['examYear'], message: 'Give the year of the exam.' });
  }
  if (body.kind === 'BANK' && body.examYear !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['examYear'],
      message: 'A question-bank set has no exam year.',
    });
  }
}

export const platformPaperCreateBody = platformPaperDraftBody
  .extend({
    items: z.array(teacherPaperItemBody).max(MAX_DRAFT_ROWS).optional(),
    fileName: z.string().trim().min(1).max(255).optional(),
  })
  .superRefine(withYearForPaper);

export const platformPaperUploadBody = platformPaperDraftBody
  .extend({
    s3Key: z.string().min(1).max(300),
    fileName: z.string().trim().min(1).max(255),
  })
  .superRefine(withYearForPaper);

export const platformBankListQuery = z.object({
  board: zBoard.optional(),
  grade: zGrade.optional(),
});

export const platformPaperEditBody = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  examYear: zExamYear.optional(),
  items: z.array(teacherPaperItemBody).max(MAX_DRAFT_ROWS).optional(),
});

export const platformPaperListQuery = z.object({
  board: zBoard.optional(),
  grade: zGrade.optional(),
  year: z.coerce.number().int().min(1990).max(2100).optional(),
  status: z.enum(['all', 'draft', 'published', 'withdrawn']).default('all'),
});

export const publishedQuestionEditBody = z.object({
  item: teacherPaperItemBody,
  confirmKeyChange: z.boolean().optional().default(false),
});

export const platformTagBody = z.object({
  subjectId: z.string().min(1),
  question: z.string().trim().min(1).max(4_000),
  options: z.array(z.string().trim().max(500)).max(6).nullish(),
});

export type PlatformPaperDraftBody = z.infer<typeof platformPaperDraftBody>;
export type PlatformTagBody = z.infer<typeof platformTagBody>;
export type PlatformPaperCreateBody = z.infer<typeof platformPaperCreateBody>;
export type PlatformPaperUploadBody = z.infer<typeof platformPaperUploadBody>;
export type PlatformPaperEditBody = z.infer<typeof platformPaperEditBody>;
export type PlatformPaperListQuery = z.infer<typeof platformPaperListQuery>;
export type PlatformBankListQuery = z.infer<typeof platformBankListQuery>;
export type PublishedQuestionEditBody = z.infer<typeof publishedQuestionEditBody>;

export type PlatformPaperState = CustomPaperStatus | 'withdrawn';

export interface PlatformPaperRow {
  kind: 'DRAFT' | 'PAPER';
  id: string;
  title: string;
  board: Board;
  grade: Grade;
  subjectId: string | null;
  subjectName: string | null;
  examYear: number | null;
  state: PlatformPaperState;
  source: 'MANUAL' | 'UPLOAD' | 'SEED';
  questionCount: number;
  totalMarks: number;
  error: string | null;
  sittings: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformBankSetRow {
  id: string;
  title: string;
  board: Board;
  grade: Grade;
  subjectId: string | null;
  subjectName: string | null;
  state: CustomPaperStatus;
  source: 'UPLOAD' | 'MANUAL';
  fileName: string | null;
  questionCount: number;
  untagged: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformPaperDraftDTO {
  id: string;
  kind: CustomPaperKind;
  title: string;
  fileName: string | null;
  board: Board;
  grade: Grade;
  subjectId: string | null;
  subjectName: string | null;
  examYear: number | null;
  status: CustomPaperStatus;
  source: 'UPLOAD' | 'MANUAL';
  error: string | null;
  publishedPaperId: string | null;
  questionCount: number;
  totalMarks: number;
  items: CustomPaperItem[];
  createdAt: string;
  updatedAt: string;
}

export type PublishedPaperItem = CustomPaperItem & { questionId: string };

export interface PublishedPaperDTO {
  id: string;
  title: string;
  board: Board;
  grade: Grade;
  subjectId: string;
  subjectName: string;
  examYear: number | null;
  source: string;
  withdrawnAt: string | null;
  sittings: number;
  totalMarks: number;
  totalSeconds: number;
  items: PublishedPaperItem[];
}

export interface PlatformTagResult {
  tag: {
    subtopicId: string;
    name: string;
    chapterName: string;
    unitName: string;
    sure: boolean;
  } | null;
  by: 'ai' | 'rule' | null;
  note: string | null;
}

export const PAPER_HELP_FORMAT = 'cwy.paperhelp/1';

export const PAPER_HELP_MAX_BYTES = 512 * 1024;

const clearable = (max: number) => z.string().trim().max(max).nullable().optional();

const workedStepSchema = z
  .object({
    step: z.string().trim().max(200).default(''),
    explanation: z.string().trim().min(1).max(1500),
  })
  .strict();

const commonErrorSchema = z.union([
  z.string().trim().min(1).max(300),
  z
    .object({
      description: z.string().trim().min(1).max(300),
      weight: z.number().min(0).max(100).optional(),
    })
    .strict(),
]);

export const paperHelpQuestionSchema = z
  .object({
    number: z.number().int().min(1).optional(),
    prompt: z.string().max(10_000).optional(),
    tipsText: clearable(500),
    strongHintText: clearable(800),
    theoryRef: clearable(1000),
    videoRef: clearable(500).refine((v) => !v || /^https:\/\//i.test(v), {
      error: 'must be an https:// link',
    }),
    workedExamples: z.array(workedStepSchema).max(20).optional(),
    commonErrors: z.array(commonErrorSchema).max(10).optional(),
  })
  .strict();

export const paperHelpSchema = z
  .object({
    format: z.literal(PAPER_HELP_FORMAT),
    paperId: z.string().min(1).max(64),
    title: z.string().max(200).optional(),
    questions: z
      .record(z.string().min(1).max(64), paperHelpQuestionSchema)
      .refine((q) => Object.keys(q).length >= 1, { error: 'list at least one question' })
      .refine((q) => Object.keys(q).length <= 200, { error: 'at most 200 questions' }),
  })
  .strict();

export type PaperHelpQuestion = z.infer<typeof paperHelpQuestionSchema>;
export type PaperHelpContent = z.infer<typeof paperHelpSchema>;

export const paperHelpUploadBody = z.object({
  fileName: z.string().trim().max(200).optional(),
  content: z.unknown(),
});
export type PaperHelpUploadBody = z.infer<typeof paperHelpUploadBody>;

export interface PaperHelpUploadResult {
  updated: number;
  unchanged: number;
}
