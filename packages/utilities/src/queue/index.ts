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
    await markJobFailed(jobId, 'Could not queue the teacher decision. Please retry.');
    throw err;
  }
  return jobId;
}

const queues = new Map<QueueName, Queue>();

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

export async function closeQueues(): Promise<void> {
  await Promise.allSettled([...queues.values()].map((queue) => queue.close()));
  queues.clear();
}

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

export async function enqueueReportGeneration(data: ReportJobData): Promise<string> {
  const payload = reportJobSchema.parse(data);
  await getQueue(QUEUE_NAMES.REPORT_GENERATION).add('generate-report', payload, {
    jobId: payload.studentPaperId,
    ...JOB_RETENTION,
  });
  return payload.studentPaperId;
}

export async function enqueueCustomPaperExtract(data: CustomPaperExtractJobData): Promise<string> {
  const payload = customPaperExtractJobSchema.parse(data);
  await getQueue(QUEUE_NAMES.CUSTOM_PAPER_EXTRACT).add(CUSTOM_PAPER_JOBS.EXTRACT, payload, {
    jobId: payload.customPaperId,
    ...AI_JOB_RETRY,
    ...JOB_RETENTION,
  });
  return payload.customPaperId;
}

export async function enqueuePaperFigures(
  data: CustomPaperExtractJobData,
  jobId: string,
): Promise<string> {
  const payload = customPaperExtractJobSchema.parse(data);
  await getQueue(QUEUE_NAMES.CUSTOM_PAPER_EXTRACT).add(CUSTOM_PAPER_JOBS.FIND_FIGURES, payload, {
    jobId,
    attempts: 1,
    ...JOB_RETENTION,
  });
  return jobId;
}

export async function enqueueTopicCommonErrors(data: TopicCommonErrorsJobData): Promise<string> {
  const payload = topicCommonErrorsJobSchema.parse(data);
  const jobId = ['common-errors', payload.tenantId, istDayKey(), payload.conceptKey].join('__');
  await getQueue(QUEUE_NAMES.COMMON_ERRORS).add(COMMON_ERRORS_JOBS.REFRESH_TOPIC, payload, {
    jobId,
    ...AI_JOB_RETRY,
    ...JOB_RETENTION,
  });
  return jobId;
}

export async function enqueueClassMoveApply(
  data: ClassMoveJobData,
  effectiveAt: Date,
): Promise<string> {
  const payload = classMoveJobSchema.parse(data);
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
  await notifications.add(
    NOTIFICATION_JOBS.FORMULA_BRUSHUP,
    {},
    { repeat: { every: 90 * 86_400_000 }, ...JOB_RETENTION },
  );
  await notifications.add(NOTIFICATION_JOBS.REVIEW_DIGEST, {}, cron(env.REVIEW_DIGEST_CRON));
  await notifications.add(NOTIFICATION_JOBS.CLASS_WEEKLY, {}, cron(env.CLASS_WEEKLY_CRON));
  await notifications.add(NOTIFICATION_JOBS.SCHOOL_WEEKLY, {}, cron(env.SCHOOL_WEEKLY_CRON));
  await notifications.add(
    NOTIFICATION_JOBS.MAIL_HEALTH,
    {},
    { repeat: { every: 15 * 60_000 }, ...JOB_RETENTION },
  );
  await studyPlan.add(STUDY_PLAN_JOB, {}, cron(env.STUDY_PLAN_CRON));
  await commonErrors.add(COMMON_ERRORS_JOBS.SWEEP, {}, cron(env.COMMON_ERRORS_CRON));
  await classMoves.add(CLASS_MOVE_JOBS.SWEEP, {}, { repeat: { every: 60_000 }, ...JOB_RETENTION });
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
