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

export const AI_JOB_RETRY = {
  attempts: 2,
  backoff: { type: 'exponential' as const, delay: 5_000 },
} as const;

export const JOB_RETENTION = {
  removeOnComplete: { age: 86_400 },
  removeOnFail: { age: 86_400 },
} as const;

const tenantScoped = { tenantId: z.string().min(1) };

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
  s3Key: z.string().optional(),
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

export const CUSTOM_PAPER_JOBS = {
  EXTRACT: 'extract-questions',
  FIND_FIGURES: 'find-figures',
} as const;

export interface PaperFiguresResult {
  found: number;
  cut: number;
  left: number;
  rows: number[];
  error?: string;
  note?: string;
}

export const emptyJobSchema = z.object({}).passthrough();

export const NOTIFICATION_JOBS = {
  DAILY_DUE_CARDS: 'daily-due-cards',
  FORMULA_BRUSHUP: 'formula-brushup',
  PARENT_DIGEST: 'parent-weekly-digest',
  WEEKLY_SHEET: 'weekly-sheet',
  REVIEW_DIGEST: 'staff-review-digest',
  CLASS_WEEKLY: 'staff-class-weekly',
  SCHOOL_WEEKLY: 'staff-school-weekly',
  MAIL_HEALTH: 'platform-mail-health',
  SCHOOL_CREATED: 'platform-school-created',
} as const;

export const schoolCreatedJobSchema = z.object({ ...tenantScoped });
export type SchoolCreatedJobData = z.infer<typeof schoolCreatedJobSchema>;

export const STUDY_PLAN_JOB = 'daily-study-plan' as const;

export const COMMON_ERRORS_JOBS = {
  SWEEP: 'common-errors-sweep',
  REFRESH_TOPIC: 'common-errors-refresh-topic',
} as const;

export const topicCommonErrorsJobSchema = z.object({
  ...tenantScoped,
  conceptKey: z.string().min(1).max(400),
});
export type TopicCommonErrorsJobData = z.infer<typeof topicCommonErrorsJobSchema>;

export const CLASS_MOVE_JOBS = {
  APPLY: 'apply-class-move',
  SWEEP: 'sweep-class-moves',
} as const;

export const classMoveJobSchema = z.object({
  ...tenantScoped,
  holdId: z.string().min(1).max(64),
});
export type ClassMoveJobData = z.infer<typeof classMoveJobSchema>;

export const PAPER_CLOCK_JOBS = {
  SWEEP: 'submit-timed-out-sittings',
} as const;

export const scaffoldPicturesJobSchema = z.object({
  ...tenantScoped,
  questionId: z.string().min(1).max(64),
});
export type ScaffoldPicturesJobData = z.infer<typeof scaffoldPicturesJobSchema>;

export const JOB_TYPES = ['AI_GRADE', 'REPORT_GENERATION', 'CUSTOM_PAPER_EXTRACT'] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const JOB_STATES = ['waiting', 'active', 'completed', 'failed'] as const;
export type JobState = (typeof JOB_STATES)[number];

export const SSE_CHANNEL = 'cwy:sse:student-paper';

export const sseMessageSchema = z.object({
  studentPaperId: z.string().min(1),
  event: z.enum(['question-graded', 'answer-review', 'report-ready']),
  payload: z.record(z.string(), z.unknown()),
});
export type SseMessage = z.infer<typeof sseMessageSchema>;
