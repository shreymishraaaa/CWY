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

/**
 * The background worker: every BullMQ consumer plus the repeatable cron
 * registrations. It listens on no port and accepts no product traffic.
 *
 * Job payloads are Zod-parsed on receipt, not just on enqueue. A malformed job —
 * from an older deploy's producer, say — then fails at the boundary with a clear
 * error rather than somewhere deep inside a processor.
 *
 * `Job` rows in PostgreSQL are updated around each durable job so the API can
 * answer a status poll without touching Redis. `markJob*` never throws on a
 * missing row: the row is a status mirror, not a lock.
 */

const workers: Worker[] = [];

/**
 * Wrap a processor with `Job` row bookkeeping.
 *
 * The result is stored on the row, which is what makes a completed job's verdict
 * survive Redis eviction and readable from any API instance.
 */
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
      // Only mark failed once BullMQ has exhausted its attempts — an earlier
      // failure is about to be retried, and a premature terminal state would make
      // a client's poller give up on a job that is still going to succeed.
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
        // Validate in place: spreading the job would lose BullMQ's own methods
        // (attemptsMade, opts, …) that the processors rely on.
        job.data = aiGradeJobSchema.parse(job.data);
        return processAiGrade(job);
      }),
      // Concurrency 5 keeps a batch of scanned answers moving without opening an
      // unbounded number of paid model calls at once.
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
        // One queue, one job at a time: a paper is never read and searched at once.
        return job.name === CUSTOM_PAPER_JOBS.FIND_FIGURES
          ? processPaperFigures(job)
          : processCustomPaperExtract(job);
      }),
      // Serial: a paper solve can write 64k tokens over ten minutes, and two at
      // once mostly buys rate-limit errors.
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
            // Validate in place, as everywhere else.
            job.data = topicCommonErrorsJobSchema.parse(job.data);
            return processTopicCommonErrors(job);
          default:
            logger.warn('Unknown common-errors job', { name: job.name });
            return null;
        }
      },
      // Serial: one paid model call at a time is plenty for a nightly batch,
      // and two at once mostly buys rate-limit errors.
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
            // A payload is data that sat in Redis: the hold must be this tenant's.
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

  // The paper's clock: submits a timed sitting left open past its time.
  // Idempotent by construction — each sitting is claimed atomically, so an
  // overlapping tick or a second worker submits nothing twice.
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

  // The pictures of a question's scaffold: two at a time, each a few paid
  // image calls, so a run of Pink questions cannot open many at once.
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
  // The worker is where papers are read and answers graded, so its log is the
  // one an operator reads when an upload fails. Never awaited, never fatal.
  void checkOpenRouterKey();
}

const shutdown = async (signal: string): Promise<void> => {
  logger.info('Shutting down worker', { signal });
  // Close consumers first so nothing new is picked up, then the producers and the
  // shared connection.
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
