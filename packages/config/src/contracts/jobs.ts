/**
 * BullMQ queue names and job payload schemas.
 *
 * Payloads are Zod-validated at both ends: the producer parses before `add()`
 * and the consumer parses on receipt, so a malformed job fails loudly at the
 * boundary instead of throwing somewhere deep inside a processor.
 */

import { z } from 'zod';
import { MAX_SCAN_PAGES } from './grading';

export const QUEUE_NAMES = {
  AI_GRADE: 'ai-grade',
  ANSWER_REVIEW: 'answer-review',
  REPORT_GENERATION: 'report-generation',
  CUSTOM_PAPER_EXTRACT: 'custom-paper-extract',
  NOTIFICATIONS: 'notifications',
  STUDY_PLAN: 'study-plan',
  COMMON_ERRORS: 'common-errors',
  CLASS_MOVES: 'class-moves',
  PAPER_CLOCK: 'paper-clock',
  SCAFFOLD_PICTURES: 'scaffold-pictures',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

/**
 * Bounded retry for jobs that call the paid AI provider: one automatic retry
 * with backoff rides out a transient Gemini/network blip instead of silently
 * dropping a grade to manual review. Safe because the processors short-circuit
 * on already-done state, so a re-run never double-finalizes or double-pays.
 */
export const AI_JOB_RETRY = {
  attempts: 2,
  backoff: { type: 'exponential' as const, delay: 5_000 },
} as const;

/** Keep a day of terminal jobs for debugging, then let Redis reclaim them. */
export const JOB_RETENTION = {
  removeOnComplete: { age: 86_400 },
  removeOnFail: { age: 86_400 },
} as const;

/**
 * Every payload carries its tenant.
 *
 * Not for convenience — the consumer loads the job's ROOT RECORD and compares
 * that record's tenant against this field before doing any paid or destructive
 * work, rejecting a mismatch without processing. A payload that could not state
 * its tenant would leave the worker with nothing to compare against, and a
 * replayed or hand-crafted job could then be made to finalize an attempt in a
 * workspace it does not belong to.
 */
const tenantScoped = { tenantId: z.string().min(1) };

// The chosen bin and reviewer are read from PostgreSQL, never trusted from Redis.
export const answerReviewJobSchema = z.object({
  ...tenantScoped,
  attemptId: z.string().min(1),
});
export type AnswerReviewJobData = z.infer<typeof answerReviewJobSchema>;

export const aiGradeJobSchema = z.object({
  ...tenantScoped,
  studentPaperId: z.string().min(1),
  questionId: z.string().min(1),
  attemptIndex: z.number().int().min(1).max(3),
  submittedAnswer: z.string().nullable(),
  answerMethod: z.enum(['OPTION', 'SCAN', 'TYPED', 'AUDIO']),
  /** A scan's first page — all a worker from before pages reads. */
  s3Key: z.string().optional(),
  /** Every page of a scan, in order. */
  s3Keys: z.array(z.string()).max(MAX_SCAN_PAGES).optional(),
});
export type AiGradeJobData = z.infer<typeof aiGradeJobSchema>;

export const reportJobSchema = z.object({
  ...tenantScoped,
  studentPaperId: z.string().min(1),
  studentId: z.string().min(1),
});
export type ReportJobData = z.infer<typeof reportJobSchema>;

export const customPaperExtractJobSchema = z.object({
  ...tenantScoped,
  customPaperId: z.string().min(1),
});
export type CustomPaperExtractJobData = z.infer<typeof customPaperExtractJobSchema>;

/**
 * The jobs on the custom-paper queue, by name. One queue, so a paper is never
 * read and searched for figures at once: it runs one job at a time.
 */
export const CUSTOM_PAPER_JOBS = {
  /** Read an uploaded paper: questions, answers, help, figures and their cuts. */
  EXTRACT: 'extract-questions',
  /** Find and cut the figures of a paper already read (same payload). */
  FIND_FIGURES: 'find-figures',
} as const;

/** What a figure search reports, as its Job row's result. */
export interface PaperFiguresResult {
  /** Figures the finder located in rows that had none noted. */
  found: number;
  /** Pictures cut out and added to the paper's rows. */
  cut: number;
  /** Figures known but not cut out, which the editor names by page. */
  left: number;
  /** The rows that gained a picture. */
  rows: number[];
  /** Set when the search could not run, in words for the teacher. */
  error?: string;
  /** Set when the figures already noted were cut but the rest could not be searched. */
  note?: string;
}

/** Cron-driven jobs carry no payload; the job *name* selects the processor. */
export const emptyJobSchema = z.object({}).passthrough();

export const NOTIFICATION_JOBS = {
  DAILY_DUE_CARDS: 'daily-due-cards',
  FORMULA_BRUSHUP: 'formula-brushup',
  PARENT_DIGEST: 'parent-weekly-digest',
  WEEKLY_SHEET: 'weekly-sheet',
  // Staff mail (apps/worker jobs/staffMail.ts). The first four are crons; a
  // school created is enqueued by the platform route that created it.
  REVIEW_DIGEST: 'staff-review-digest',
  CLASS_WEEKLY: 'staff-class-weekly',
  SCHOOL_WEEKLY: 'staff-school-weekly',
  MAIL_HEALTH: 'platform-mail-health',
  SCHOOL_CREATED: 'platform-school-created',
} as const;

/** `platform-school-created` — which school, so the alert can name it. */
export const schoolCreatedJobSchema = z.object({ ...tenantScoped });
export type SchoolCreatedJobData = z.infer<typeof schoolCreatedJobSchema>;

export const STUDY_PLAN_JOB = 'daily-study-plan' as const;

/**
 * Practice-topic common errors. The nightly SWEEP finds every (tenant, topic)
 * with new practice data and enqueues one REFRESH per pair, so a model call
 * that fails is retried on its own instead of re-running the whole night.
 */
export const COMMON_ERRORS_JOBS = {
  SWEEP: 'common-errors-sweep',
  REFRESH_TOPIC: 'common-errors-refresh-topic',
} as const;

/** One topic at one school. `conceptKey` is the TOPIC's, year-independent. */
export const topicCommonErrorsJobSchema = z.object({
  ...tenantScoped,
  conceptKey: z.string().min(1).max(400),
});
export type TopicCommonErrorsJobData = z.infer<typeof topicCommonErrorsJobSchema>;

/**
 * Class moves held for a student in a test (`ClassMoveHold`). APPLY runs once
 * per hold, timed for the end of the student's two-minute countdown; SWEEP is
 * the cron that applies anything due that APPLY missed, and the moves whose
 * test was abandoned.
 */
export const CLASS_MOVE_JOBS = {
  APPLY: 'apply-class-move',
  SWEEP: 'sweep-class-moves',
} as const;

export const classMoveJobSchema = z.object({
  ...tenantScoped,
  holdId: z.string().min(1).max(64),
});
export type ClassMoveJobData = z.infer<typeof classMoveJobSchema>;

/**
 * The paper's clock (`contracts/paperClock.ts`). SWEEP is the once-a-minute cron
 * that submits every timed sitting whose clock ran out with nobody on the exam
 * screen to submit it — a closed tab, a dead battery.
 */
export const PAPER_CLOCK_JOBS = {
  SWEEP: 'submit-timed-out-sittings',
} as const;

/**
 * Draw the pictures of one question's scaffold (the Pink rung of a question
 * with a picture). One job per question — `tenantId` is the workspace that
 * owns the question, and keeps the pictures.
 */
export const scaffoldPicturesJobSchema = z.object({
  ...tenantScoped,
  questionId: z.string().min(1).max(64),
});
export type ScaffoldPicturesJobData = z.infer<typeof scaffoldPicturesJobSchema>;

/** Discriminator for `Job` rows, mirroring the queue that produced them. */
export const JOB_TYPES = ['AI_GRADE', 'REPORT_GENERATION', 'CUSTOM_PAPER_EXTRACT'] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const JOB_STATES = ['waiting', 'active', 'completed', 'failed'] as const;
export type JobState = (typeof JOB_STATES)[number];

/** Redis pub/sub channel carrying worker → API events for SSE relay. */
export const SSE_CHANNEL = 'cwy:sse:student-paper';

export const sseMessageSchema = z.object({
  studentPaperId: z.string().min(1),
  event: z.enum(['question-graded', 'answer-review', 'report-ready']),
  payload: z.record(z.string(), z.unknown()),
});
export type SseMessage = z.infer<typeof sseMessageSchema>;
