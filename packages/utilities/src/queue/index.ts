/**
 * BullMQ queue handles and producers.
 *
 * Queues are created lazily and cached, so importing this module opens no
 * connection. The old code constructed a `Queue` at module scope in five separate
 * files, which is what made importing a job module a side effect.
 *
 * Producers enqueue; consumers live in `apps/worker`. Nothing is ever processed
 * inline in a request.
 *
 * Every producer here uses a NATURAL KEY as its `jobId`. That is the idempotency
 * mechanism: re-enqueueing the same logical work reuses the id instead of
 * creating a second job, and the processors additionally short-circuit on
 * already-done state, so a replay never double-finalizes or double-pays for an
 * AI call.
 */

import { Queue, type JobsOptions } from 'bullmq';
import {
  AI_JOB_RETRY,
  CLASS_MOVE_JOBS,
  COMMON_ERRORS_JOBS,
  JOB_RETENTION,
  NOTIFICATION_JOBS,
  PAPER_CLOCK_JOBS,
  QUEUE_NAMES,
  STUDY_PLAN_JOB,
  aiGradeJobSchema,
  answerReviewJobSchema,
  type AnswerReviewJobData,
  classMoveJobSchema,
  type ClassMoveJobData,
  CUSTOM_PAPER_JOBS,
  customPaperExtractJobSchema,
  reportJobSchema,
  scaffoldPicturesJobSchema,
  type ScaffoldPicturesJobData,
  schoolCreatedJobSchema,
  type SchoolCreatedJobData,
  topicCommonErrorsJobSchema,
  type AiGradeJobData,
  type CustomPaperExtractJobData,
  type QueueName,
  type ReportJobData,
  type TopicCommonErrorsJobData,
} from '@cwy/config/contracts';
import { env, istDayKey, logger } from '@cwy/config';
import { redisConnectionOptions } from '../redis';
import { markJobFailed, recordJobQueued } from '../jobs';

export const answerReviewJobId = (attemptId: string): string => `answer-review__${attemptId}`;

export async function enqueueAnswerReview(data: AnswerReviewJobData): Promise<string> {
  const payload = answerReviewJobSchema.parse(data);
  const jobId = answerReviewJobId(payload.attemptId);
  const queue = getQueue(QUEUE_NAMES.ANSWER_REVIEW);
  const existing = await queue.getJob(jobId);
  if (existing) {
    const state = await existing.getState();
    if (state !== 'failed' && state !== 'completed') return jobId;
    await existing.remove();
  }
  await recordJobQueued({ id: jobId, type: 'ANSWER_REVIEW', tenantId: payload.tenantId });
  try {
    await queue.add('resolve-answer-review', payload, {
      jobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
    });
  } catch (err) {
    // A saved choice without a queued job must remain retryable in the UI.
    await markJobFailed(jobId, 'Could not queue the teacher decision. Please retry.');
    throw err;
  }
  return jobId;
}

const queues = new Map<QueueName, Queue>();

/** Lazily create (and cache) a queue handle. */
export function getQueue(name: QueueName): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, {
      connection: redisConnectionOptions(),
      defaultJobOptions: JOB_RETENTION,
    });
    queues.set(name, queue);
  }
  return queue;
}

/** Close every open queue. For graceful shutdown and test teardown. */
export async function closeQueues(): Promise<void> {
  await Promise.allSettled([...queues.values()].map((queue) => queue.close()));
  queues.clear();
}

/**
 * Enqueue an AI grading job for one attempt.
 *
 * `jobId` is `${studentPaperId}:${questionId}:${attemptIndex}`. A terminal job
 * with that id is removed first, so a genuine re-attempt at the same index (a
 * retry after a failure) can be re-queued while a duplicate submit cannot create
 * a second in-flight job.
 *
 * No tenant component in the job id, deliberately: `studentPaperId` is a cuid
 * that is globally unique and permanently bound to one workspace, so it already
 * implies the tenant. Adding one would widen the key without making it any more
 * unique, and two ids for the same work is how a double-grade happens. The
 * tenant travels in the PAYLOAD instead, where the consumer checks it against
 * the loaded row.
 */
export function aiGradeJobId(
  data: Pick<AiGradeJobData, 'studentPaperId' | 'questionId' | 'attemptIndex'>,
): string {
  return `${data.studentPaperId}:${data.questionId}:${data.attemptIndex}`;
}

export async function enqueueAiGrade(data: AiGradeJobData): Promise<string> {
  const payload = aiGradeJobSchema.parse(data);
  const jobId = aiGradeJobId(payload);
  const queue = getQueue(QUEUE_NAMES.AI_GRADE);

  const existing = await queue.getJob(jobId);
  if (existing) {
    const state = await existing.getState();
    if (state === 'completed' || state === 'failed') {
      await existing.remove();
    } else {
      logger.info('AI grade job already in flight; reusing', { jobId, state });
      return jobId;
    }
  }

  await queue.add('grade-attempt', payload, {
    jobId,
    ...AI_JOB_RETRY,
    ...JOB_RETENTION,
  });
  return jobId;
}

/**
 * Draw one question's scaffold pictures. Keyed by the question, so every
 * student who reaches its Pink rung while they are drawn waits on the same
 * job — a class reaching it together pays for one drawing. A finished job is
 * replaced only when asked again, which the route does only while pictures
 * are still missing.
 */
export async function enqueueScaffoldPictures(data: ScaffoldPicturesJobData): Promise<string> {
  const payload = scaffoldPicturesJobSchema.parse(data);
  const jobId = `scaffold-pictures__${payload.questionId}`;
  const queue = getQueue(QUEUE_NAMES.SCAFFOLD_PICTURES);
  const existing = await queue.getJob(jobId);
  if (existing) {
    const state = await existing.getState();
    if (state !== 'completed' && state !== 'failed') return jobId;
    await existing.remove();
  }
  await queue.add('draw-scaffold-pictures', payload, {
    jobId,
    ...AI_JOB_RETRY,
    ...JOB_RETENTION,
  });
  return jobId;
}

/**
 * Enqueue report generation for a submitted paper.
 *
 * `jobId` is the studentPaperId, so a session's report is generated exactly once
 * no matter how many times submit is retried.
 */
export async function enqueueReportGeneration(data: ReportJobData): Promise<string> {
  const payload = reportJobSchema.parse(data);
  await getQueue(QUEUE_NAMES.REPORT_GENERATION).add('generate-report', payload, {
    jobId: payload.studentPaperId,
    ...JOB_RETENTION,
  });
  return payload.studentPaperId;
}

/** Enqueue PDF extraction and AI solving for an uploaded teacher paper. */
export async function enqueueCustomPaperExtract(data: CustomPaperExtractJobData): Promise<string> {
  const payload = customPaperExtractJobSchema.parse(data);
  await getQueue(QUEUE_NAMES.CUSTOM_PAPER_EXTRACT).add(CUSTOM_PAPER_JOBS.EXTRACT, payload, {
    jobId: payload.customPaperId,
    ...AI_JOB_RETRY,
    ...JOB_RETENTION,
  });
  return payload.customPaperId;
}

/**
 * Enqueue a figure search for a paper already read. `jobId` is the caller's
 * — one per request, which the route reuses while one is still running — and
 * is also the id of the Job row the editor polls.
 */
export async function enqueuePaperFigures(
  data: CustomPaperExtractJobData,
  jobId: string,
): Promise<string> {
  const payload = customPaperExtractJobSchema.parse(data);
  await getQueue(QUEUE_NAMES.CUSTOM_PAPER_EXTRACT).add(CUSTOM_PAPER_JOBS.FIND_FIGURES, payload, {
    jobId,
    // A spent quota or an unreadable paper fails the same way twice; the job
    // reports it in words instead of being retried.
    attempts: 1,
    ...JOB_RETENTION,
  });
  return jobId;
}

/**
 * Enqueue one (tenant, topic) common-errors refresh. Called by the nightly sweep.
 *
 * The job id is the natural key plus the IST day, so the sweep re-ticking, or a
 * second worker running it, lands on the job already queued for tonight
 * instead of paying for a second model call. The processor additionally
 * short-circuits on a pair it already looked at in the window. The tenant is in
 * the key because the same topic at two schools is two pieces of work.
 */
export async function enqueueTopicCommonErrors(data: TopicCommonErrorsJobData): Promise<string> {
  const payload = topicCommonErrorsJobSchema.parse(data);
  // BullMQ rejects most ids containing ':', so the parts are joined with '__'.
  const jobId = ['common-errors', payload.tenantId, istDayKey(), payload.conceptKey].join('__');
  await getQueue(QUEUE_NAMES.COMMON_ERRORS).add(COMMON_ERRORS_JOBS.REFRESH_TOPIC, payload, {
    jobId,
    ...AI_JOB_RETRY,
    ...JOB_RETENTION,
  });
  return jobId;
}

/**
 * Apply a held class move at the end of the student's countdown.
 *
 * Keyed by the hold AND its deadline: a retried submit or a double enqueue
 * lands on the job already waiting, while a newer countdown for the same
 * student gets its own. Missing it costs a minute, not the move — the sweep
 * applies anything due.
 */
export async function enqueueClassMoveApply(
  data: ClassMoveJobData,
  effectiveAt: Date,
): Promise<string> {
  const payload = classMoveJobSchema.parse(data);
  // BullMQ rejects most ids containing ':', so the parts are joined with '__'.
  const jobId = ['class-move', payload.holdId, effectiveAt.getTime()].join('__');
  await getQueue(QUEUE_NAMES.CLASS_MOVES).add(CLASS_MOVE_JOBS.APPLY, payload, {
    jobId,
    delay: Math.max(0, effectiveAt.getTime() - Date.now()),
    attempts: 3,
    backoff: { type: 'exponential', delay: 5_000 },
    ...JOB_RETENTION,
  });
  return jobId;
}

/**
 * Tell the platform super admins a school was created. Keyed on the school, so
 * a retried request cannot announce it twice.
 */
export async function enqueueSchoolCreatedMail(data: SchoolCreatedJobData): Promise<string> {
  const payload = schoolCreatedJobSchema.parse(data);
  const jobId = `school-created__${payload.tenantId}`;
  await getQueue(QUEUE_NAMES.NOTIFICATIONS).add(NOTIFICATION_JOBS.SCHOOL_CREATED, payload, {
    jobId,
    attempts: 3,
    backoff: { type: 'exponential', delay: 10_000 },
    ...JOB_RETENTION,
  });
  return jobId;
}

/**
 * Register the repeatable cron jobs. Called once at worker boot.
 *
 * All schedules run in Asia/Kolkata: these are student-facing nudges, so "18:00"
 * has to mean 18:00 where the student is.
 */
export async function scheduleRepeatableJobs(): Promise<void> {
  const notifications = getQueue(QUEUE_NAMES.NOTIFICATIONS);
  const studyPlan = getQueue(QUEUE_NAMES.STUDY_PLAN);
  const commonErrors = getQueue(QUEUE_NAMES.COMMON_ERRORS);
  const classMoves = getQueue(QUEUE_NAMES.CLASS_MOVES);
  const paperClock = getQueue(QUEUE_NAMES.PAPER_CLOCK);

  const cron = (pattern: string): JobsOptions => ({
    repeat: { pattern, tz: 'Asia/Kolkata' },
    ...JOB_RETENTION,
  });

  await notifications.add(NOTIFICATION_JOBS.DAILY_DUE_CARDS, {}, cron(env.NOTIF_CRON));
  await notifications.add(NOTIFICATION_JOBS.PARENT_DIGEST, {}, cron(env.PARENT_DIGEST_CRON));
  await notifications.add(NOTIFICATION_JOBS.WEEKLY_SHEET, {}, cron(env.WEEKLY_SHEET_CRON));
  // Quarterly rather than cron-shaped: the formula brush-up is a "you last
  // missed this 90 days ago" nudge, not a calendar event.
  await notifications.add(
    NOTIFICATION_JOBS.FORMULA_BRUSHUP,
    {},
    { repeat: { every: 90 * 86_400_000 }, ...JOB_RETENTION },
  );
  // Staff mail: a teacher's review reminder, and the Monday class and school
  // summaries — in school hours, which are also IST.
  await notifications.add(NOTIFICATION_JOBS.REVIEW_DIGEST, {}, cron(env.REVIEW_DIGEST_CRON));
  await notifications.add(NOTIFICATION_JOBS.CLASS_WEEKLY, {}, cron(env.CLASS_WEEKLY_CRON));
  await notifications.add(NOTIFICATION_JOBS.SCHOOL_WEEKLY, {}, cron(env.SCHOOL_WEEKLY_CRON));
  // Every quarter hour: failed mail reaches the super admins within fifteen
  // minutes, and at most once for each hour it happened in.
  await notifications.add(
    NOTIFICATION_JOBS.MAIL_HEALTH,
    {},
    { repeat: { every: 15 * 60_000 }, ...JOB_RETENTION },
  );
  await studyPlan.add(STUDY_PLAN_JOB, {}, cron(env.STUDY_PLAN_CRON));
  await commonErrors.add(COMMON_ERRORS_JOBS.SWEEP, {}, cron(env.COMMON_ERRORS_CRON));
  // Every minute: the safety net under each move's own timed job, and what
  // releases a move whose test was abandoned.
  await classMoves.add(CLASS_MOVE_JOBS.SWEEP, {}, { repeat: { every: 60_000 }, ...JOB_RETENTION });
  // Every minute: a timed paper left open past its clock is submitted for the
  // student, at most a minute after its grace ran out.
  await paperClock.add(PAPER_CLOCK_JOBS.SWEEP, {}, { repeat: { every: 60_000 }, ...JOB_RETENTION });

  logger.info('Repeatable jobs registered');
}

export {
  QUEUE_NAMES,
  NOTIFICATION_JOBS,
  STUDY_PLAN_JOB,
  COMMON_ERRORS_JOBS,
  CLASS_MOVE_JOBS,
  PAPER_CLOCK_JOBS,
};
export type {
  AiGradeJobData,
  ReportJobData,
  CustomPaperExtractJobData,
  TopicCommonErrorsJobData,
  QueueName,
};
