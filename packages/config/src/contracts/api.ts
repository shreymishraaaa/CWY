/**
 * Zod request schemas shared by `apps/api` (validation) and `apps/web`
 * (react-hook-form resolvers), so a form and its endpoint cannot drift.
 */

import { z } from 'zod';
import { BOARDS, GRADES } from '../constants';

export const zBoard = z.enum(BOARDS);
export const zGrade = z.enum(GRADES);

/** Required board+grade filter. Every content query is scoped by board. */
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

export const scanPresignBody = z.object({
  studentPaperId: z.string().min(1),
  questionId: z.string().min(1),
  contentType: z.enum(Object.keys(UPLOAD_CONTENT_TYPES) as [keyof typeof UPLOAD_CONTENT_TYPES]),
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
  /** Object key returned by the presign endpoint (SCAN). */
  s3Key: z.string().max(300).optional(),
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

export const tutorTurnSchema = z.object({
  role: z.enum(['student', 'tutor']),
  message: z.string().max(1_000),
});

export const tutorSessionBody = z.object({
  questionId: z.string().min(1),
  studentHistory: z.array(tutorTurnSchema).max(8),
});

export const tutorTopicBody = z.object({
  subtopicId: z.string().min(1),
  studentHistory: z.array(tutorTurnSchema).max(8),
});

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
export type ProfileBody = z.infer<typeof profileBody>;
export type AttemptBody = z.infer<typeof attemptBody>;
export type DoubtBody = z.infer<typeof doubtBody>;
export type TutorSessionBody = z.infer<typeof tutorSessionBody>;
export type TutorTopicBody = z.infer<typeof tutorTopicBody>;
