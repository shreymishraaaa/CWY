import { Worker, type Job } from 'bullmq';
import { env, logger } from '@cwy/config';
import {
  AI_JOB_RETRY,
  CLASS_MOVE_JOBS,
  COMMON_ERRORS_JOBS,
  NOTIFICATION_JOBS,
  PAPER_CLOCK_JOBS,
  QUEUE_NAMES,
  STUDY_PLAN_JOB,
  aiGradeJobSchema,
  answerReviewJobSchema,
  classMoveJobSchema,
  CUSTOM_PAPER_JOBS,
  customPaperExtractJobSchema,
  reportJobSchema,
  scaffoldPicturesJobSchema,
  schoolCreatedJobSchema,
  topicCommonErrorsJobSchema,
} from '@cwy/config/contracts';
import {
  applyClassMove,
  applyDueClassMoves,
  processDailyStudyPlans,
  submitTimedOutSittings,
} from '@cwy/core';
import { checkOpenRouterKey } from '@cwy/core/ai';
import { prisma } from '@cwy/db';
import {
  closeQueues,
  closeRedis,
  markJobActive,
  markJobCompleted,
  markJobFailed,
  redisConnectionOptions,
  scheduleRepeatableJobs,
} from '@cwy/utilities';
import { processAiGrade } from './jobs/aiGrade';
import { processAnswerReview } from './jobs/answerReview';
import { processReportGeneration } from './jobs/reportGeneration';
import { processCustomPaperExtract } from './jobs/customPaperExtract';
import { processPaperFigures } from './jobs/paperFigures';
import { processScaffoldPictures } from './jobs/scaffoldPictures';
import {
  processDailyDueCards,
  processFormulaBrushup,
  processParentDigest,
  processWeeklySheets,
} from './jobs/notifications';
import { processCommonErrorsSweep, processTopicCommonErrors } from './jobs/commonErrors';
import {
  processClassWeekly,
  processMailHealth,
  processReviewDigest,
  processSchoolCreated,
  processSchoolWeekly,
} from './jobs/staffMail';

const workers: Worker[] = [];

function tracked<T, R>(handler: (job: Job<T>) => Promise<R>) {
  return async (job: Job<T>): Promise<R> => {
    const id = job.id ?? '';
    await markJobActive(id);
    try {
      const result = await handler(job);
      await markJobCompleted(id, result);
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const attemptsAllowed = job.opts.attempts ?? 1;
      if (job.attemptsMade + 1 >= attemptsAllowed) {
        await markJobFailed(id, message);
      }
      throw err;
    }
  };
}

function register(worker: Worker, label: string): Worker {
  worker.on('failed', (job, err) => {
    logger.error(`${label} job failed`, { jobId: job?.id, name: job?.name, err: err.message });
  });
  worker.on('error', (err) => {
    logger.error(`${label} worker error`, { err: err.message });
  });
  workers.push(worker);
  return worker;
}

async function main(): Promise<void> {
  const connection = redisConnectionOptions();

  register(
    new Worker(
      QUEUE_NAMES.ANSWER_REVIEW,
      tracked(async (job) => {
        job.data = answerReviewJobSchema.parse(job.data);
        return processAnswerReview(job);
      }),
      { connection, concurrency: 3 },
    ),
    'answer-review',
  );

  register(
    new Worker(
      QUEUE_NAMES.AI_GRADE,
      tracked(async (job) => {
        job.data = aiGradeJobSchema.parse(job.data);
        return processAiGrade(job);
      }),
      { connection, concurrency: 5 },
    ),
    'ai-grade',
  );

  register(
    new Worker(
      QUEUE_NAMES.REPORT_GENERATION,
      tracked(async (job) => {
        job.data = reportJobSchema.parse(job.data);
        return processReportGeneration(job);
      }),
      { connection, concurrency: 3 },
    ),
    'report-generation',
  );

  register(
    new Worker(
      QUEUE_NAMES.CUSTOM_PAPER_EXTRACT,
      tracked(async (job) => {
        job.data = customPaperExtractJobSchema.parse(job.data);
        return job.name === CUSTOM_PAPER_JOBS.FIND_FIGURES
          ? processPaperFigures(job)
          : processCustomPaperExtract(job);
      }),
      { connection, concurrency: 1 },
    ),
    'custom-paper-extract',
  );

  register(
    new Worker(
      QUEUE_NAMES.NOTIFICATIONS,
      async (job: Job) => {
        switch (job.name) {
          case NOTIFICATION_JOBS.DAILY_DUE_CARDS:
            return processDailyDueCards();
          case NOTIFICATION_JOBS.FORMULA_BRUSHUP:
            return processFormulaBrushup();
          case NOTIFICATION_JOBS.PARENT_DIGEST:
            return processParentDigest();
          case NOTIFICATION_JOBS.WEEKLY_SHEET:
            return processWeeklySheets();
          case NOTIFICATION_JOBS.REVIEW_DIGEST:
            return processReviewDigest();
          case NOTIFICATION_JOBS.CLASS_WEEKLY:
            return processClassWeekly();
          case NOTIFICATION_JOBS.SCHOOL_WEEKLY:
            return processSchoolWeekly();
          case NOTIFICATION_JOBS.MAIL_HEALTH:
            return processMailHealth();
          case NOTIFICATION_JOBS.SCHOOL_CREATED:
            return processSchoolCreated(schoolCreatedJobSchema.parse(job.data).tenantId);
          default:
            logger.warn('Unknown notification job', { name: job.name });
            return null;
        }
      },
      { connection },
    ),
    'notifications',
  );

  register(
    new Worker(
      QUEUE_NAMES.STUDY_PLAN,
      async (job: Job) => {
        if (job.name === STUDY_PLAN_JOB) return processDailyStudyPlans();
        logger.warn('Unknown study-plan job', { name: job.name });
        return null;
      },
      { connection },
    ),
    'study-plan',
  );

  register(
    new Worker(
      QUEUE_NAMES.COMMON_ERRORS,
      async (job: Job) => {
        switch (job.name) {
          case COMMON_ERRORS_JOBS.SWEEP:
            return processCommonErrorsSweep();
          case COMMON_ERRORS_JOBS.REFRESH_TOPIC:
            job.data = topicCommonErrorsJobSchema.parse(job.data);
            return processTopicCommonErrors(job);
          default:
            logger.warn('Unknown common-errors job', { name: job.name });
            return null;
        }
      },
      { connection, concurrency: 1 },
    ),
    'common-errors',
  );

  register(
    new Worker(
      QUEUE_NAMES.CLASS_MOVES,
      async (job: Job) => {
        switch (job.name) {
          case CLASS_MOVE_JOBS.APPLY: {
            job.data = classMoveJobSchema.parse(job.data);
            const { tenantId, holdId } = job.data as { tenantId: string; holdId: string };
            const hold = await prisma.classMoveHold.findUnique({
              where: { id: holdId },
              select: { tenantId: true },
            });
            if (hold && hold.tenantId !== tenantId) {
              throw new Error('Tenant mismatch between class-move job and its hold');
            }
            return applyClassMove(holdId);
          }
          case CLASS_MOVE_JOBS.SWEEP:
            return applyDueClassMoves();
          default:
            logger.warn('Unknown class-move job', { name: job.name });
            return null;
        }
      },
      { connection },
    ),
    'class-moves',
  );

  register(
    new Worker(
      QUEUE_NAMES.PAPER_CLOCK,
      async (job: Job) => {
        if (job.name === PAPER_CLOCK_JOBS.SWEEP) return submitTimedOutSittings();
        logger.warn('Unknown paper-clock job', { name: job.name });
        return null;
      },
      { connection },
    ),
    'paper-clock',
  );

  register(
    new Worker(
      QUEUE_NAMES.SCAFFOLD_PICTURES,
      async (job: Job) => {
        job.data = scaffoldPicturesJobSchema.parse(job.data);
        return processScaffoldPictures(job);
      },
      { connection, concurrency: 2 },
    ),
    'scaffold-pictures',
  );

  await scheduleRepeatableJobs();

  logger.info('CWY worker started', {
    workers: workers.length,
    env: env.NODE_ENV,
    aiRetry: AI_JOB_RETRY.attempts,
  });
  void checkOpenRouterKey();
}

const shutdown = async (signal: string): Promise<void> => {
  logger.info('Shutting down worker', { signal });
  await Promise.allSettled(workers.map((worker) => worker.close()));
  await closeQueues();
  await closeRedis();
  process.exit(0);
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

main().catch((err) => {
  logger.error('Worker bootstrap failed', { err: (err as Error).message });
  process.exit(1);
});
