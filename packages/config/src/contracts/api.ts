/**
 * Zod request schemas shared by `apps/api` (validation) and `apps/web`
 * (react-hook-form resolvers), so a form and its endpoint cannot drift.
 */

import { z } from 'zod';
import { LEVEL_CODE_RE } from '../constants';
import { QUESTION_VIDEOS, SIMILAR_PER_QUESTION } from './authoring';
import { MAX_SCAN_PAGES } from './grading';
import type { PaperFigureRef, QuestionImageItem, VideoDTO } from './domain';

/**
 * The marks a teacher gives a written answer — a flagged one, or a correction
 * of the AI's. Whole and half marks, as a board examiner gives them; the route
 * holds it to the question's maximum, which only the server knows.
 */
export const teacherMarksBody = z.object({ marks: z.number().min(0).max(1_000).multipleOf(0.5) });
export type TeacherMarksBody = z.infer<typeof teacherMarksBody>;

/**
 * A board or grade code, by shape. Whether it EXISTS is the database's answer —
 * every board/grade column has a foreign key to its table — so a request naming
 * a board nobody created is refused where it is written, not guessed at here.
 * The one definition: `tenancy.ts` and `@cwy/core/ai` import these.
 */
export const zBoard = z.string().trim().regex(LEVEL_CODE_RE, { error: 'Unknown board.' });
export const zGrade = z.string().trim().regex(LEVEL_CODE_RE, { error: 'Unknown grade.' });

/** Required board+grade filter. Every content query is scoped by board. */
/**
 * `GET /videos/search` — what the student's video library looks for. Bounded,
 * because each miss spends YouTube quota; the same query is cached for a week.
 */
export const videoSearchQuery = z.object({
  q: z.string().trim().min(3).max(160),
});
export type VideoSearchQuery = z.infer<typeof videoSearchQuery>;

/**
 * One stored video, as a paper row saves it and `Question.videos` holds it.
 * The thumbnail must be YouTube's own image host: a row is a teacher's to
 * edit, and every student's browser loads what it names.
 */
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

/**
 * A stored list of videos, read back: what parses is kept, in order, once
 * each and no more than a question carries. A row from before videos, or a
 * malformed entry, reads as nothing rather than failing the read.
 */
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

// ── Uploads ─────────────────────────────────────────────────────────────────
//
// Content types are an allowlist, not a suggestion: the extension is derived
// from it and baked into the S3 object key.

export const UPLOAD_CONTENT_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
} as const;

export const PDF_CONTENT_TYPE = 'application/pdf' as const;

/** 10 MB, matching the old multer limit on teacher paper uploads. */
export const MAX_PDF_BYTES = 10 * 1024 * 1024;

/**
 * 15 MB, for an answer scan or doubt photo. Image presigns declare no size, so
 * this is enforced where the bytes are read: a full-resolution phone photo is
 * well under it, and the whole image is buffered and sent inline to the model.
 */
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

/**
 * 100 MB, for a class book. A separate limit rather than a raised
 * `MAX_PDF_BYTES`: a whole textbook is ten times a question paper, and a paper
 * is read by a paid AI call that should never be handed one.
 */
export const MAX_BOOK_BYTES = 100 * 1024 * 1024;

/**
 * A PDF book for one classroom — `POST /tenant-admin/classrooms/:id/books/presign`.
 * The classroom comes from the path and is re-loaded with the tenant; the key
 * comes back from the server.
 */
export const classBookPresignBody = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.literal(PDF_CONTENT_TYPE, { error: 'Books are PDF files.' }),
  sizeBytes: z.number().int().positive().max(MAX_BOOK_BYTES),
});

/** Registers a book after the browser has uploaded it directly to S3. */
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
  /** Which page of the answer is being uploaded, from 1: it names the stored file. */
  page: z.number().int().min(1).max(MAX_SCAN_PAGES).optional(),
});

export const doubtPresignBody = z.object({
  contentType: z.enum(Object.keys(UPLOAD_CONTENT_TYPES) as [keyof typeof UPLOAD_CONTENT_TYPES]),
});

/**
 * Teacher question-paper upload. Presigned like every other upload — the PDF
 * bytes go straight to S3 and the worker fetches them, so Express never proxies
 * or base64-encodes a file body.
 */
export const paperPresignBody = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.literal(PDF_CONTENT_TYPE),
  sizeBytes: z.number().int().positive().max(MAX_PDF_BYTES),
});

// ── Question images ─────────────────────────────────────────────────────────

/**
 * The pictures a question can carry: what every browser displays. Not HEIC,
 * which most cannot, and never SVG, which can carry script. Drawn from the
 * one upload allowlist, so an accepted type always has an extension.
 */
export const QUESTION_IMAGE_CONTENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const satisfies readonly (keyof typeof UPLOAD_CONTENT_TYPES)[];

/** 5 MB: a figure or a phone photo of one, never a whole scanned paper. */
export const MAX_QUESTION_IMAGE_BYTES = 5 * 1024 * 1024;

/** Pictures on the question itself. A paper's figure, or a few, never a gallery. */
export const MAX_QUESTION_IMAGES = 4;

/** The most options a question has, and so the most option pictures: one each. */
export const MAX_OPTIONS = 6;

/** Everything one row can carry: its own pictures and one per option. */
export const MAX_ROW_IMAGES = MAX_QUESTION_IMAGES + MAX_OPTIONS;

/** A PUT URL for a picture a teacher adds to a question. The API chooses the key. */
export const questionImagePresignBody = z.object({
  contentType: z.enum(QUESTION_IMAGE_CONTENT_TYPES),
  sizeBytes: z.number().int().positive().max(MAX_QUESTION_IMAGE_BYTES),
});

/** A box on a picture or a page: [ymin, xmin, ymax, xmax], each 0–1000 of it. */
const boxBody = z.tuple([
  z.number().min(0).max(1000),
  z.number().min(0).max(1000),
  z.number().min(0).max(1000),
  z.number().min(0).max(1000),
]);

/** A box with a real area and its corners in order, or null. */
function realBox(box: readonly number[]): [number, number, number, number] | null {
  const [ymin, xmin, ymax, xmax] = box as [number, number, number, number];
  return ymax - ymin >= 10 && xmax - xmin >= 10 ? [ymin, xmin, ymax, xmax] : null;
}

/**
 * A question's picture as a row saves it. Only keys are kept — the URL an
 * editor was shown expires — and every key is checked against the workspace
 * before it is accepted.
 *
 * `option` says which choice the picture IS (0-based), for a question whose
 * choices are pictures; absent, it is the question's own.
 *
 * `source` is what the picture was cut from — the page of the uploaded paper,
 * or the photo a teacher added — with the box and turn that cut it, so the
 * crop can be redrawn wider as well as tighter. A draft keeps it; a published
 * question does not, because the whole page is never a student's to see.
 */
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

/** Where a figure was seen on a page of the uploaded PDF, and whose it is. */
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

/**
 * A row's pictures as a draft keeps them: what parses is kept, in order, once
 * each, no more than four of the question's own and one per option — with the
 * source each was cut from, and never a URL, which is signed afresh per read.
 */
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

/**
 * A row's pictures as a published question stores them: the draft's rule,
 * without the source — a student's question carries the cut, never the page.
 */
export function storedQuestionImages(raw: unknown): QuestionImageItem[] {
  return draftQuestionImages(raw).map(({ source: _source, ...image }) => image);
}

/**
 * A similar question's own pictures — its figure, and one per choice when its
 * choices are pictures — by the stored rule: nothing a similar question shows
 * is ever cut again, so it keeps no source.
 */
export function similarQuestionImages(raw: unknown): QuestionImageItem[] {
  return storedQuestionImages(raw);
}

/** Every object key a row's pictures name — each picture and what it was cut from. */
export function questionImageKeys(
  images: readonly QuestionImageItem[] | null | undefined,
): string[] {
  return [
    ...new Set(
      (images ?? []).flatMap((image) => [image.key, ...(image.source ? [image.source.key] : [])]),
    ),
  ];
}

/** Every key a paper row names: its own pictures and each of its similar questions'. */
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

/**
 * Figure boxes, read back: well-formed ones only — a box with a real area,
 * corners in order — and no more than a row carries.
 */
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

/** Signed URLs for the pictures an editor shows. Keys only; the API checks each. */
export const questionImageUrlsBody = z.object({
  keys: z.array(z.string().min(1).max(400)).min(1).max(60),
});

// ── Teacher papers ─────────────────────────────────────────────────────────

/** The audience is chosen before either manual entry or PDF extraction. */
export const teacherPaperDraftBody = z.object({
  title: z.string().trim().min(1).max(200),
  classroomId: z.string().min(1),
  subjectId: z.string().min(1),
});

/** Registers a PDF after the browser has uploaded it directly to S3. */
export const teacherPaperUploadBody = teacherPaperDraftBody.extend({
  s3Key: z.string().min(1).max(300),
  fileName: z.string().trim().min(1).max(255),
});

export const zTeamPart = z.enum(['T', 'E', 'A', 'M']);

/** One step of a marking scheme — what earns the mark, and how many it carries. */
export const markingStepBody = z.object({
  step: z.string().trim().max(300),
  marks: z.number().min(0).max(100),
});

/**
 * One similar question on a paper row — what a student meets at a later try.
 * Only what must differ from the row is here; publish takes the rest from it.
 * Shape-checked only: whether it is publishable is `similarQuestionProblem`.
 */
export const similarQuestionBody = z.object({
  question: z.string().max(4_000).default(''),
  answer: z.string().max(8_000).default(''),
  options: z.array(z.string().trim().max(500)).max(6).nullish(),
  correctOptionIdx: z.number().int().min(0).nullish(),
  lightHint: z.string().max(500).optional().default(''),
  explanation: z.string().max(4_000).optional().default(''),
  markingScheme: z.array(markingStepBody).max(20).optional().default([]),
  mistakes: z.array(z.string().max(300)).max(10).optional().default([]),
  // No default: one sent from a tab opened before similar questions had
  // pictures must not read as "remove its picture" (`withStoredPictures`).
  images: z
    .array(questionImageBody)
    .max(MAX_ROW_IMAGES, {
      error: `A similar question carries at most ${MAX_ROW_IMAGES} pictures.`,
    })
    .optional(),
});

/** One editable question row in a manual or extracted paper draft. */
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
    // TEAM and the teacher's settings. All optional, so a draft saved before
    // they existed still validates.
    explanation: z.string().max(4_000).optional().default(''),
    markingScheme: z.array(markingStepBody).max(20).optional().default([]),
    mistakes: z.array(z.string().max(300)).max(10).optional().default([]),
    allocatedSeconds: z.number().int().min(15).max(3_600).nullish(),
    wordLimit: z.number().int().min(5).max(1_000).nullish(),
    videoRef: z.string().trim().max(500).nullish(),
    // No default: a row sent without it — from a tab opened before videos —
    // must not read as "remove them all" where only what changed is written.
    videos: z
      .array(videoBody)
      .max(QUESTION_VIDEOS.max, {
        error: `A question carries at most ${QUESTION_VIDEOS.max} videos.`,
      })
      .optional(),
    // No default: a row from a tab opened before images must not read as
    // "remove them all" where only what changed is written.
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

/**
 * Draft TEAM for one row. `fill` writes only the asked parts that are blank and
 * leaves what the teacher wrote; `rewrite` replaces the asked parts.
 */
export const teacherPaperGenerateBody = z.object({
  index: z.number().int().min(1).max(60),
  parts: z.array(zTeamPart).min(1).max(4).default(['T', 'E', 'A', 'M']),
  mode: z.enum(['fill', 'rewrite']).default('fill'),
});

/**
 * Draft one row's similar questions again — the tries-2-and-3 questions an
 * upload drafts for every row. Replaces what the row had.
 */
export const teacherPaperSimilarBody = z.object({
  index: z.number().int().min(1).max(60),
});

/**
 * `POST …/marking-schemes` — the paper editor's "Generate marking scheme",
 * teacher's and platform's. With an `index`, that written row's scheme is
 * written (or written again); without one, every written row that has none
 * gets one. Built on each row's own model answer, which is left as it is.
 */
export const paperMarkingSchemeBody = z.object({
  index: z.number().int().min(1).max(60).optional(),
});

/** One editor request's AI time — a whole paper's missing schemes, retries included. */
export const MARKING_SCHEME_REQUEST_BUDGET_MS = 120_000;

/** Covers the server's whole budget, with headroom for the response. */
export const MARKING_SCHEME_REQUEST_TIMEOUT_MS = MARKING_SCHEME_REQUEST_BUDGET_MS + 15_000;

/** Re-tag one row of a draft against the subject's real sub-topics. */
export const teacherPaperTagBody = z.object({
  index: z.number().int().min(1).max(60),
});

/** Find one row's YouTube videos again — what an upload finds for every row. */
export const teacherPaperVideosBody = z.object({
  index: z.number().int().min(1).max(60),
});

/** Start a paper that already has rows — the ticked questions from "From your content". */
export const teacherPaperCreateBody = teacherPaperDraftBody.extend({
  items: z.array(teacherPaperItemBody).max(60).optional(),
});

/** Tag a question that is not on a paper yet — the Author page. */
export const conceptTagBody = z.object({
  text: z.string().trim().min(1).max(4_000),
  subjectId: z.string().min(1),
  chapterId: z.string().min(1).optional(),
});

/** Draft TEAM for a question that is not on a paper yet — the Author page. */
export const teamDraftBody = z.object({
  item: teacherPaperItemBody,
  subjectId: z.string().min(1),
  parts: z.array(zTeamPart).min(1).max(4).default(['T', 'E', 'A', 'M']),
  mode: z.enum(['fill', 'rewrite']).default('fill'),
});

/** `GET /teacher/question-bank` — one subject at a time. */
export const questionBankQuery = z.object({
  subjectId: z.string().min(1),
  q: z.string().trim().max(200).optional(),
  chapterId: z.string().max(64).optional(),
  type: z.enum(['MCQ', 'SHORT_DESC', 'MEDIUM_DESC', 'LONG_DESC']).optional(),
});

/** "From your content": pasted teaching material in, candidate questions out. */
export const contentIngestBody = z.object({
  text: z.string().trim().min(20).max(30_000),
  subjectId: z.string().min(1),
  chapterId: z.string().min(1).optional(),
  mode: z.enum(['FROM_CONTENT', 'SAME', 'SIMILAR']).default('FROM_CONTENT'),
  count: z.number().int().min(1).max(12).default(5),
});

/**
 * Author one question into the bank. The same row the paper editor edits, plus
 * where it lives. A school teacher's question goes into their own school's
 * bank; only CWY's workspace writes the shared one — the server decides which,
 * never the body.
 */
export const authorQuestionBody = z
  .object({
    item: teacherPaperItemBody,
    subtopicId: z.string().min(1),
    board: zBoard,
    grade: zGrade,
    difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(),
    /** Other sub-topics it also tests — tags, not a second home. */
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

// ── Profile ─────────────────────────────────────────────────────────────────

export const profileBody = z.object({
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().max(80).optional(),
  // Accepted here only while unset, so onboarding can still answer the
  // questionnaire in two calls. Changing an established scope is a different
  // operation with different consequences — see academicScopeBody.
  board: zBoard.optional(),
  grade: zGrade.optional(),
  // `school` is gone. It was free text the student typed, slugified, and then
  // compared as an authorization key — so spelling a school's name correctly
  // joined it. The workspace now comes from the URL and is a foreign key.
  phone: z.string().trim().max(20).optional(),
  parentEmail: z.string().trim().email().max(255).optional(),
});

/**
 * Changing an established board/grade.
 *
 * Split out of `profileBody` deliberately. Riding along with a name or phone
 * edit is how a scope change could happen as a side effect of an unrelated save,
 * and this is not a field edit — it re-points every scoped query the student
 * makes, and closes one StudentScopePeriod to open another.
 *
 * Both fields are required even when only one is changing, so the request states
 * the intended destination rather than a delta against a row the client may have
 * read some time ago.
 */
export const academicScopeBody = z.object({
  board: zBoard,
  grade: zGrade,
});
export type AcademicScopeBody = z.infer<typeof academicScopeBody>;

// ── Exam ────────────────────────────────────────────────────────────────────

export const createStudentPaperBody = z.object({
  paperId: z.string().min(1),
});

export const attemptBody = z.object({
  questionId: z.string().min(1),
  attemptIndex: z.number().int().min(1).max(3),
  answerMethod: z.enum(['OPTION', 'SCAN', 'TYPED', 'SKIPPED']),
  /** Selected option index (OPTION) or free text (TYPED). */
  answer: z.string().max(8_000).nullable().optional(),
  /** Object key returned by the presign endpoint (SCAN) — a one-page scan. */
  s3Key: z.string().max(300).optional(),
  /** Every page of a scan, in order, each a key from the presign endpoint. */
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

// ── Doubt & tutor ───────────────────────────────────────────────────────────

export const doubtBody = z
  .object({
    text: z.string().trim().max(2_000).optional(),
    s3Key: z.string().max(300).optional(),
  })
  .refine((value) => Boolean(value.text?.trim() || value.s3Key), {
    message: 'Provide either a typed question or an uploaded photo.',
  });

/**
 * The tutor is stateless, so the client resends the conversation. A `tutor` turn
 * here is therefore only a CLAIM about what the tutor said: the server screens
 * every turn, whatever its role, before any of it reaches the model.
 */
export const tutorTurnSchema = z.object({
  role: z.enum(['student', 'tutor']),
  message: z.string().max(1_000),
});

/** Reasoning shares the output cap; leave room for the tutor's visible reply. */
export const TUTOR_AI_LIMITS = {
  maxOutputTokens: 16_384,
  maxAttempts: 3,
  attemptTimeoutMs: 30_000,
  /**
   * Photos of a student's handwritten answers sent with one turn, the latest
   * try's first. The chat is stateless, so every turn carries them again:
   * three tries of ten pages each would be thirty pictures a message.
   */
  maxAnswerPhotos: 6,
} as const;

/** Cover every server attempt, with headroom for backoff and HTTP transit. */
export const TUTOR_REQUEST_TIMEOUT_MS =
  TUTOR_AI_LIMITS.maxAttempts * TUTOR_AI_LIMITS.attemptTimeoutMs + 10_000;

export const tutorSessionBody = z.object({
  questionId: z.string().min(1),
  studentHistory: z.array(tutorTurnSchema).max(8),
});

export const tutorTopicBody = z.object({
  subtopicId: z.string().min(1),
  studentHistory: z.array(tutorTurnSchema).max(8),
  /** The question the chat is about — a report row's, a helpline's — so it is never asked for. */
  questionId: z.string().min(1).optional(),
  /** The sitting it was answered in, on a student's report: its tries go with the question. */
  studentPaperId: z.string().min(1).optional(),
});

// ── Handwriting reader (platform console) ───────────────────────────────────

/**
 * A picture of handwriting for the super admin's reader. Presigned like every
 * other upload; the size is declared so the PUT is signed for exactly it, and
 * the bytes are capped again where the API reads them.
 */
export const handwritingPresignBody = z.object({
  contentType: z.enum(Object.keys(UPLOAD_CONTENT_TYPES) as [keyof typeof UPLOAD_CONTENT_TYPES]),
  sizeBytes: z.number().int().positive().max(MAX_IMAGE_BYTES),
});

/**
 * Which model reads a picture. `scan` is the model that reads students' written
 * answers in an exam (`ANSWER_SCAN_MODEL`, pinned), so its reading is what a
 * student's scan would get; `handwriting` is the reader's own lighter model
 * (`OPENROUTER_HANDWRITING_MODEL`), kept for the operator to compare against
 * and never used on a student's answer. The client names a reader, never a
 * model: which paid model runs stays the server's to say.
 */
export const HANDWRITING_READERS = ['scan', 'handwriting'] as const;
export type HandwritingReader = (typeof HANDWRITING_READERS)[number];

/** Reads the picture uploaded to `s3Key`. The key is checked against its owner. */
export const handwritingReadBody = z.object({
  s3Key: z.string().min(1).max(400),
  reader: z.enum(HANDWRITING_READERS).default('scan'),
});

/** `GET /platform/handwriting/readers` — each reader and the model it is now. */
export interface HandwritingReaderDTO {
  reader: HandwritingReader;
  model: string;
}

/** One reading, retries included — someone is watching the screen for it. */
export const HANDWRITING_READ_BUDGET_MS = 150_000;

/** Covers the server's whole budget, with headroom for the upload's HTTP transit. */
export const HANDWRITING_REQUEST_TIMEOUT_MS = HANDWRITING_READ_BUDGET_MS + 15_000;

/** What `POST /platform/handwriting/read` answers. */
export interface HandwritingReadingDTO {
  /** The handwriting, line for line; `[illegible]` where a word could not be read. */
  text: string;
  /** The model's own 0–1 score for the reading as a whole; null when it gave none. */
  confidence: number | null;
  /** True when the output screen stopped the reading from being shown. */
  withheld: boolean;
  /** Which reader was asked, and the OpenRouter model that read it. */
  reader: HandwritingReader;
  model: string;
  durationMs: number;
}

// ── Question reports ────────────────────────────────────────────────────────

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
