import { Prisma, prisma, type JobState, type JobType } from '@cwy/db';
import { logger } from '@cwy/config';
import { SSE_CHANNEL, sseMessageSchema, type SseMessage } from '@cwy/config/contracts';
import { createSubscriber, getRedis } from './redis';

export interface JobRecordInput {
  id: string;
  type: JobType;
  tenantId: string;
  studentId?: string | null;
  studentPaperId?: string | null;
  questionId?: string | null;
}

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
    update: { state: 'waiting', result: Prisma.DbNull, error: null, completedAt: null },
  });
}

export async function markJobActive(id: string): Promise<void> {
  await prisma.job
    .update({ where: { id }, data: { state: 'active', attempts: { increment: 1 } } })
    .catch(() => {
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

export async function publishExamEvent(message: SseMessage): Promise<void> {
  const payload = sseMessageSchema.parse(message);
  await getRedis().publish(SSE_CHANNEL, JSON.stringify(payload));
}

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
