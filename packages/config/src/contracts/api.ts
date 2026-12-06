import { z } from 'zod';
import { LEVEL_CODE_RE } from '../constants';
import { QUESTION_VIDEOS, SIMILAR_PER_QUESTION } from './authoring';
import { MAX_SCAN_PAGES } from './grading';
import type { PaperFigureRef, QuestionImageItem, VideoDTO } from './domain';

export const teacherMarksBody = z.object({ marks: z.number().min(0).max(1_000).multipleOf(0.5) });
export type TeacherMarksBody = z.infer<typeof teacherMarksBody>;

export const zBoard = z.string().trim().regex(LEVEL_CODE_RE, { error: 'Unknown board.' });
export const zGrade = z.string().trim().regex(LEVEL_CODE_RE, { error: 'Unknown grade.' });

export const videoSearchQuery = z.object({
  q: z.string().trim().min(3).max(160),
});
export type VideoSearchQuery = z.infer<typeof videoSearchQuery>;

export const videoBody = z.object({
  id: z.string().regex(/^[\w-]{11}$/, { error: 'A video must be one YouTube video.' }),
  title: z.string().trim().min(1).max(200),
  channel: z.string().trim().max(120).default(''),
  thumbnailUrl: z
    .string()
    .max(300)
    .regex(/^https:\/\/i\d?\.ytimg\.com\//, { error: 'A video’s picture must come from YouTube.' })
    .nullable()
    .default(null),
  durationSeconds: z.number().int().min(0).max(86_400).nullish(),
  views: z.number().int().min(0).nullish(),
  publishedAt: z.string().max(40).nullish(),
});

export function storedVideos(raw: unknown): VideoDTO[] {
  if (!Array.isArray(raw)) return [];
  const videos: VideoDTO[] = [];
  for (const entry of raw) {
    const parsed = videoBody.safeParse(entry);
    if (!parsed.success || videos.some((video) => video.id === parsed.data.id)) continue;
    videos.push(parsed.data);
    if (videos.length >= QUESTION_VIDEOS.max) break;
  }
  return videos;
}

export const boardGradeQuery = z.object({
  board: zBoard,
  grade: zGrade,
});

export const UPLOAD_CONTENT_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
} as const;

export const PDF_CONTENT_TYPE = 'application/pdf' as const;

export const MAX_PDF_BYTES = 10 * 1024 * 1024;

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

export const MAX_BOOK_BYTES = 100 * 1024 * 1024;

export const classBookPresignBody = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.literal(PDF_CONTENT_TYPE, { error: 'Books are PDF files.' }),
  sizeBytes: z.number().int().positive().max(MAX_BOOK_BYTES),
});

export const classBookRegisterBody = z.object({
  title: z.string().trim().min(1, 'Give the book a title.').max(200),
  s3Key: z.string().min(1).max(400),
  fileName: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().positive().max(MAX_BOOK_BYTES),
});
export type ClassBookRegisterBody = z.infer<typeof classBookRegisterBody>;

export const scanPresignBody = z.object({
  studentPaperId: z.string().min(1),
  questionId: z.string().min(1),
  contentType: z.enum(Object.keys(UPLOAD_CONTENT_TYPES) as [keyof typeof UPLOAD_CONTENT_TYPES]),
  page: z.number().int().min(1).max(MAX_SCAN_PAGES).optional(),
});

export const doubtPresignBody = z.object({
  contentType: z.enum(Object.keys(UPLOAD_CONTENT_TYPES) as [keyof typeof UPLOAD_CONTENT_TYPES]),
});

export const paperPresignBody = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.literal(PDF_CONTENT_TYPE),
  sizeBytes: z.number().int().positive().max(MAX_PDF_BYTES),
});

export const QUESTION_IMAGE_CONTENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const satisfies readonly (keyof typeof UPLOAD_CONTENT_TYPES)[];

export const MAX_QUESTION_IMAGE_BYTES = 5 * 1024 * 1024;

export const MAX_QUESTION_IMAGES = 4;

export const MAX_OPTIONS = 6;

export const MAX_ROW_IMAGES = MAX_QUESTION_IMAGES + MAX_OPTIONS;

export const questionImagePresignBody = z.object({
  contentType: z.enum(QUESTION_IMAGE_CONTENT_TYPES),
  sizeBytes: z.number().int().positive().max(MAX_QUESTION_IMAGE_BYTES),
});

const boxBody = z.tuple([
  z.number().min(0).max(1000),
  z.number().min(0).max(1000),
  z.number().min(0).max(1000),
  z.number().min(0).max(1000),
]);

function realBox(box: readonly number[]): [number, number, number, number] | null {
  const [ymin, xmin, ymax, xmax] = box as [number, number, number, number];
  return ymax - ymin >= 10 && xmax - xmin >= 10 ? [ymin, xmin, ymax, xmax] : null;
}

export const questionImageBody = z.object({
  key: z.string().min(1).max(400),
  width: z.number().int().positive().max(20_000).nullish(),
  height: z.number().int().positive().max(20_000).nullish(),
  alt: z.string().trim().max(300).nullish(),
  option: z
    .number()
    .int()
    .min(0)
    .max(MAX_OPTIONS - 1)
    .nullish(),
  source: z
    .object({
      key: z.string().min(1).max(400),
      box: boxBody,
      rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
    })
    .nullish(),
});

export const paperFigureBody = z.object({
  page: z.number().int().min(1).max(1_000),
  box: boxBody,
  option: z
    .number()
    .int()
    .min(0)
    .max(MAX_OPTIONS - 1)
    .nullish(),
});

export function draftQuestionImages(raw: unknown): QuestionImageItem[] {
  if (!Array.isArray(raw)) return [];
  const images: QuestionImageItem[] = [];
  for (const entry of raw) {
    const parsed = questionImageBody.safeParse(entry);
    if (!parsed.success || images.some((image) => image.key === parsed.data.key)) continue;
    const { key, width, height, alt, option, source } = parsed.data;
    const own = option === null || option === undefined;
    if (own && images.filter((image) => image.option == null).length >= MAX_QUESTION_IMAGES) {
      continue;
    }
    if (!own && images.some((image) => image.option === option)) continue;
    const box = source ? realBox(source.box) : null;
    images.push({
      key,
      width: width ?? null,
      height: height ?? null,
      alt: alt || null,
      ...(own ? {} : { option }),
      ...(source && box ? { source: { key: source.key, box, rotate: source.rotate ?? 0 } } : {}),
    });
  }
  return images;
}

export function storedQuestionImages(raw: unknown): QuestionImageItem[] {
  return draftQuestionImages(raw).map(({ source: _source, ...image }) => image);
}

export function similarQuestionImages(raw: unknown): QuestionImageItem[] {
  return storedQuestionImages(raw);
}

export function questionImageKeys(
  images: readonly QuestionImageItem[] | null | undefined,
): string[] {
  return [
    ...new Set(
      (images ?? []).flatMap((image) => [image.key, ...(image.source ? [image.source.key] : [])]),
    ),
  ];
}

export function rowPictureKeys(row: {
  images?: readonly QuestionImageItem[] | null;
  similar?: readonly { images?: readonly QuestionImageItem[] | null }[] | null;
}): string[] {
  return [
    ...new Set([
      ...questionImageKeys(row.images),
      ...(row.similar ?? []).flatMap((similar) => questionImageKeys(similar.images)),
    ]),
  ];
}

export function paperFigureRefs(raw: unknown): PaperFigureRef[] {
  if (!Array.isArray(raw)) return [];
  const figures: PaperFigureRef[] = [];
  for (const entry of raw) {
    const parsed = paperFigureBody.safeParse(entry);
    if (!parsed.success) continue;
    const box = realBox(parsed.data.box);
    if (!box) continue;
    const option = parsed.data.option;
    figures.push({ page: parsed.data.page, box, ...(option == null ? {} : { option }) });
    if (figures.length >= MAX_ROW_IMAGES) break;
  }
  return figures;
}

export const questionImageUrlsBody = z.object({
  keys: z.array(z.string().min(1).max(400)).min(1).max(60),
});

export const teacherPaperDraftBody = z.object({
  title: z.string().trim().min(1).max(200),
  classroomId: z.string().min(1),
  subjectId: z.string().min(1),
});

export const teacherPaperUploadBody = teacherPaperDraftBody.extend({
  s3Key: z.string().min(1).max(300),
  fileName: z.string().trim().min(1).max(255),
});

export const zTeamPart = z.enum(['T', 'E', 'A', 'M']);

export const markingStepBody = z.object({
  step: z.string().trim().max(300),
  marks: z.number().min(0).max(100),
});

export const similarQuestionBody = z.object({
  question: z.string().max(4_000).default(''),
  answer: z.string().max(8_000).default(''),
  options: z.array(z.string().trim().max(500)).max(6).nullish(),
  correctOptionIdx: z.number().int().min(0).nullish(),
  lightHint: z.string().max(500).optional().default(''),
  explanation: z.string().max(4_000).optional().default(''),
  markingScheme: z.array(markingStepBody).max(20).optional().default([]),
  mistakes: z.array(z.string().max(300)).max(10).optional().default([]),
  images: z
    .array(questionImageBody)
    .max(MAX_ROW_IMAGES, {
      error: `A similar question carries at most ${MAX_ROW_IMAGES} pictures.`,
    })
    .optional(),
});

export const teacherPaperItemBody = z
  .object({
    index: z.number().int().min(1).max(60),
    type: z.enum(['MCQ', 'SHORT_DESC', 'MEDIUM_DESC', 'LONG_DESC']).optional(),
    question: z.string().max(4_000).default(''),
    answer: z.string().max(8_000).default(''),
    marks: z.number().positive().max(100).nullish(),
    lightHint: z.string().max(500).optional().default(''),
    strongHint: z.string().max(800).optional().default(''),
    concept: z.string().max(80).optional().default(''),
    options: z.array(z.string().trim().max(500)).max(6).nullish(),
    correctOptionIdx: z.number().int().min(0).nullish(),
    explanation: z.string().max(4_000).optional().default(''),
    markingScheme: z.array(markingStepBody).max(20).optional().default([]),
    mistakes: z.array(z.string().max(300)).max(10).optional().default([]),
    allocatedSeconds: z.number().int().min(15).max(3_600).nullish(),
    wordLimit: z.number().int().min(5).max(1_000).nullish(),
    videoRef: z.string().trim().max(500).nullish(),
    videos: z
      .array(videoBody)
      .max(QUESTION_VIDEOS.max, {
        error: `A question carries at most ${QUESTION_VIDEOS.max} videos.`,
      })
      .optional(),
    images: z
      .array(questionImageBody)
      .max(MAX_ROW_IMAGES, {
        error: `A question carries at most ${MAX_QUESTION_IMAGES} pictures, and one per option.`,
      })
      .optional(),
    figures: z.array(paperFigureBody).max(MAX_ROW_IMAGES).optional(),
    subtopicId: z.string().max(64).nullish(),
    bankId: z.string().max(64).nullish(),
    aiDrafted: z.array(zTeamPart).max(4).optional().default([]),
    similar: z.array(similarQuestionBody).max(SIMILAR_PER_QUESTION).optional().default([]),
  })
  .superRefine((item, ctx) => {
    const hasIdx = item.correctOptionIdx !== null && item.correctOptionIdx !== undefined;
    if (hasIdx && (!Array.isArray(item.options) || item.correctOptionIdx! >= item.options.length)) {
      ctx.addIssue({
        code: 'custom',
        message: `Q${item.index}: correct choice is out of range.`,
      });
    }
  });

export const teacherPaperEditBody = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  items: z.array(teacherPaperItemBody).max(60).optional(),
});

export const teacherPaperGenerateBody = z.object({
  index: z.number().int().min(1).max(60),
  parts: z.array(zTeamPart).min(1).max(4).default(['T', 'E', 'A', 'M']),
  mode: z.enum(['fill', 'rewrite']).default('fill'),
});

export const teacherPaperSimilarBody = z.object({
  index: z.number().int().min(1).max(60),
});

export const paperMarkingSchemeBody = z.object({
  index: z.number().int().min(1).max(60).optional(),
});

export const MARKING_SCHEME_REQUEST_BUDGET_MS = 120_000;

export const MARKING_SCHEME_REQUEST_TIMEOUT_MS = MARKING_SCHEME_REQUEST_BUDGET_MS + 15_000;

export const teacherPaperTagBody = z.object({
  index: z.number().int().min(1).max(60),
});

export const teacherPaperVideosBody = z.object({
  index: z.number().int().min(1).max(60),
});

export const teacherPaperCreateBody = teacherPaperDraftBody.extend({
  items: z.array(teacherPaperItemBody).max(60).optional(),
});

export const conceptTagBody = z.object({
  text: z.string().trim().min(1).max(4_000),
  subjectId: z.string().min(1),
  chapterId: z.string().min(1).optional(),
});

export const teamDraftBody = z.object({
  item: teacherPaperItemBody,
  subjectId: z.string().min(1),
  parts: z.array(zTeamPart).min(1).max(4).default(['T', 'E', 'A', 'M']),
  mode: z.enum(['fill', 'rewrite']).default('fill'),
});

export const questionBankQuery = z.object({
  subjectId: z.string().min(1),
  q: z.string().trim().max(200).optional(),
  chapterId: z.string().max(64).optional(),
  type: z.enum(['MCQ', 'SHORT_DESC', 'MEDIUM_DESC', 'LONG_DESC']).optional(),
});

export const contentIngestBody = z.object({
  text: z.string().trim().min(20).max(30_000),
  subjectId: z.string().min(1),
  chapterId: z.string().min(1).optional(),
  mode: z.enum(['FROM_CONTENT', 'SAME', 'SIMILAR']).default('FROM_CONTENT'),
  count: z.number().int().min(1).max(12).default(5),
});

export const authorQuestionBody = z
  .object({
    item: teacherPaperItemBody,
    subtopicId: z.string().min(1),
    board: zBoard,
    grade: zGrade,
    difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(),
    tags: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  })
  .superRefine(({ item }, ctx) => {
    if (item.question.trim().length < 3) {
      ctx.addIssue({ code: 'custom', message: 'Write the question first.' });
    }
    if (item.type === 'MCQ') {
      const options = (item.options ?? []).filter((o) => o.trim());
      if (
        options.length < 2 ||
        item.correctOptionIdx === null ||
        item.correctOptionIdx === undefined
      ) {
        ctx.addIssue({ code: 'custom', message: 'An MCQ needs two options and a correct choice.' });
      }
    } else if (!item.answer.trim()) {
      ctx.addIssue({ code: 'custom', message: 'A written question needs a model answer.' });
    }
  });

export const profileBody = z.object({
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().max(80).optional(),
  board: zBoard.optional(),
  grade: zGrade.optional(),
  phone: z.string().trim().max(20).optional(),
  parentEmail: z.string().trim().email().max(255).optional(),
});

export const academicScopeBody = z.object({
  board: zBoard,
  grade: zGrade,
});
export type AcademicScopeBody = z.infer<typeof academicScopeBody>;

export const createStudentPaperBody = z.object({
  paperId: z.string().min(1),
});

export const attemptBody = z.object({
  questionId: z.string().min(1),
  attemptIndex: z.number().int().min(1).max(3),
  answerMethod: z.enum(['OPTION', 'SCAN', 'TYPED', 'SKIPPED']),
  answer: z.string().max(8_000).nullable().optional(),
  s3Key: z.string().max(300).optional(),
  s3Keys: z.array(z.string().max(300)).min(1).max(MAX_SCAN_PAGES).optional(),
  secondsTaken: z.number().int().min(0).max(86_400),
});

export const integrityEventBody = z.object({
  questionId: z.string().min(1).optional(),
  type: z.string().min(1).max(64),
  meta: z.record(z.string(), z.unknown()).optional(),
});

export const timeSyncBody = z.object({
  totalTimeOnTask: z.number().int().min(0).optional(),
  hintTimeSeconds: z.number().int().min(0).optional(),
  videoTimeSeconds: z.number().int().min(0).optional(),
  theoryTimeSeconds: z.number().int().min(0).optional(),
});

export const doubtBody = z
  .object({
    text: z.string().trim().max(2_000).optional(),
    s3Key: z.string().max(300).optional(),
  })
  .refine((value) => Boolean(value.text?.trim() || value.s3Key), {
    message: 'Provide either a typed question or an uploaded photo.',
  });

export const tutorTurnSchema = z.object({
  role: z.enum(['student', 'tutor']),
  message: z.string().max(1_000),
});

export const TUTOR_AI_LIMITS = {
  maxOutputTokens: 16_384,
  maxAttempts: 3,
  attemptTimeoutMs: 30_000,
  maxAnswerPhotos: 6,
} as const;

export const TUTOR_REQUEST_TIMEOUT_MS =
  TUTOR_AI_LIMITS.maxAttempts * TUTOR_AI_LIMITS.attemptTimeoutMs + 10_000;

export const tutorSessionBody = z.object({
  questionId: z.string().min(1),
  studentHistory: z.array(tutorTurnSchema).max(8),
});

export const tutorTopicBody = z.object({
  subtopicId: z.string().min(1),
  studentHistory: z.array(tutorTurnSchema).max(8),
  questionId: z.string().min(1).optional(),
  studentPaperId: z.string().min(1).optional(),
});

export const handwritingPresignBody = z.object({
  contentType: z.enum(Object.keys(UPLOAD_CONTENT_TYPES) as [keyof typeof UPLOAD_CONTENT_TYPES]),
  sizeBytes: z.number().int().positive().max(MAX_IMAGE_BYTES),
});

export const HANDWRITING_READERS = ['scan', 'handwriting'] as const;
export type HandwritingReader = (typeof HANDWRITING_READERS)[number];

export const handwritingReadBody = z.object({
  s3Key: z.string().min(1).max(400),
  reader: z.enum(HANDWRITING_READERS).default('scan'),
});

export interface HandwritingReaderDTO {
  reader: HandwritingReader;
  model: string;
}

export const HANDWRITING_READ_BUDGET_MS = 150_000;

export const HANDWRITING_REQUEST_TIMEOUT_MS = HANDWRITING_READ_BUDGET_MS + 15_000;

export interface HandwritingReadingDTO {
  text: string;
  confidence: number | null;
  withheld: boolean;
  reader: HandwritingReader;
  model: string;
  durationMs: number;
}

export const questionReportBody = z.object({
  reason: z.string().trim().min(1).max(120),
  note: z.string().trim().max(1_000).optional(),
});

export type ScanPresignBody = z.infer<typeof scanPresignBody>;
export type DoubtPresignBody = z.infer<typeof doubtPresignBody>;
export type PaperPresignBody = z.infer<typeof paperPresignBody>;
export type TeacherPaperDraftBody = z.infer<typeof teacherPaperDraftBody>;
export type TeacherPaperUploadBody = z.infer<typeof teacherPaperUploadBody>;
export type TeacherPaperItemBody = z.infer<typeof teacherPaperItemBody>;
export type TeacherPaperEditBody = z.infer<typeof teacherPaperEditBody>;
export type TeacherPaperGenerateBody = z.infer<typeof teacherPaperGenerateBody>;
export type TeacherPaperTagBody = z.infer<typeof teacherPaperTagBody>;
export type TeacherPaperSimilarBody = z.infer<typeof teacherPaperSimilarBody>;
export type TeacherPaperVideosBody = z.infer<typeof teacherPaperVideosBody>;
export type TeacherPaperCreateBody = z.infer<typeof teacherPaperCreateBody>;
export type ConceptTagBody = z.infer<typeof conceptTagBody>;
export type TeamDraftBody = z.infer<typeof teamDraftBody>;
export type PaperMarkingSchemeBody = z.infer<typeof paperMarkingSchemeBody>;
export type QuestionBankQuery = z.infer<typeof questionBankQuery>;
export type ContentIngestBody = z.infer<typeof contentIngestBody>;
export type AuthorQuestionBody = z.infer<typeof authorQuestionBody>;
export type ProfileBody = z.infer<typeof profileBody>;
export type AttemptBody = z.infer<typeof attemptBody>;
export type DoubtBody = z.infer<typeof doubtBody>;
export type TutorSessionBody = z.infer<typeof tutorSessionBody>;
export type TutorTopicBody = z.infer<typeof tutorTopicBody>;
export type HandwritingPresignBody = z.infer<typeof handwritingPresignBody>;
export type HandwritingReadBody = z.infer<typeof handwritingReadBody>;
