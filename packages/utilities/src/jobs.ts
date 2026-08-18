/**
 * Job status tracking and the SSE event relay.
 *
 * PostgreSQL — not BullMQ introspection — is the system of record for job status.
 * That is what lets any API instance answer a status poll, and lets status survive
 * Redis eviction of a completed job.
 *
 * The relay exists because of a real defect in the old stack: Socket.IO ran
 * without a Redis adapter, so events emitted from the worker process never
 * reached clients connected to an API process. The poller was silently doing all
 * the work. Here the worker publishes to a Redis channel and every API instance
 * relays to its own SSE subscribers, so live progress actually works.
 */

import { Prisma, prisma, type JobState, type JobType } from '@cwy/db';
import { logger } from '@cwy/config';
import { SSE_CHANNEL, sseMessageSchema, type SseMessage } from '@cwy/config/contracts';
import { createSubscriber, getRedis } from './redis';

export interface JobRecordInput {
  id: string;
  type: JobType;
  /**
   * The workspace the job's root record belongs to.
   *
   * Required, not optional. The worker compares this against the tenant of the
   * row it loads before doing any paid or destructive work, so a job that
   * cannot state its tenant is a job that cannot be safely consumed.
   */
  tenantId: string;
  studentId?: string | null;
  studentPaperId?: string | null;
  questionId?: string | null;
}

/** Record a job as queued. Idempotent — a replay updates the row in place. */
export async function recordJobQueued(input: JobRecordInput): Promise<void> {
  await prisma.job.upsert({
    where: { id: input.id },
    create: {
      id: input.id,
      type: input.type,
      state: 'waiting',
      tenantId: input.tenantId,
      studentId: input.studentId ?? null,
      studentPaperId: input.studentPaperId ?? null,
      questionId: input.questionId ?? null,
    },
    // A re-queue resets the terminal fields, otherwise a poller would keep
    // reading the previous run's result. `Prisma.DbNull` (not plain `null`) is
    // how a Json column is actually cleared.
    update: { state: 'waiting', result: Prisma.DbNull, error: null, completedAt: null },
  });
}

export async function markJobActive(id: string): Promise<void> {
  await prisma.job
    .update({ where: { id }, data: { state: 'active', attempts: { increment: 1 } } })
    .catch(() => {
      // A job with no row is not fatal: the row is a status mirror, not a lock.
      logger.warn('markJobActive: no job row', { id });
    });
}

export async function markJobCompleted(id: string, result: unknown): Promise<void> {
  await prisma.job
    .update({
      where: { id },
      data: {
        state: 'completed',
        result: (result ?? Prisma.DbNull) as Prisma.InputJsonValue,
        error: null,
        completedAt: new Date(),
      },
    })
    .catch(() => logger.warn('markJobCompleted: no job row', { id }));
}

export async function markJobFailed(id: string, error: string): Promise<void> {
  await prisma.job
    .update({
      where: { id },
      data: { state: 'failed', error: error.slice(0, 2_000), completedAt: new Date() },
    })
    .catch(() => logger.warn('markJobFailed: no job row', { id }));
}

export interface JobStatusRow {
  jobId: string;
  state: JobState;
  result: unknown;
  error: string | null;
  tenantId: string;
  studentId: string | null;
  studentPaperId: string | null;
}

/** Read a job's status. Ownership is checked by the caller. */
export async function getJobStatus(id: string): Promise<JobStatusRow | null> {
  const job = await prisma.job.findUnique({ where: { id } });
  if (!job) return null;
  return {
    jobId: job.id,
    state: job.state,
    result: job.result,
    error: job.error,
    tenantId: job.tenantId,
    studentId: job.studentId,
    studentPaperId: job.studentPaperId,
  };
}

// ─────────────────────────── SSE relay ───────────────────────────

/** Publish an exam event. Called by the worker and by the synchronous MCQ path. */
export async function publishExamEvent(message: SseMessage): Promise<void> {
  const payload = sseMessageSchema.parse(message);
  await getRedis().publish(SSE_CHANNEL, JSON.stringify(payload));
}

/**
 * Subscribe to exam events.
 *
 * Returns an unsubscribe function. Each call opens its own connection because
 * Redis puts a subscribed connection into a mode where it cannot serve normal
 * commands — the API opens exactly one for the lifetime of the process and fans
 * out to SSE responses in memory.
 */
export function subscribeExamEvents(onMessage: (message: SseMessage) => void): () => void {
  const subscriber = createSubscriber();

  void subscriber.subscribe(SSE_CHANNEL).catch((err) => {
    logger.error('Failed to subscribe to the exam event channel', { err: err.message });
  });

  subscriber.on('message', (_channel, raw) => {
    const parsed = sseMessageSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      logger.warn('Discarded malformed SSE message');
      return;
    }
    onMessage(parsed.data);
  });

  return () => {
    void subscriber.quit();
  };
}
