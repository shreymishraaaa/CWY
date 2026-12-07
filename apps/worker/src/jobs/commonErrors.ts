import type { Job } from 'bullmq';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import type { TopicCommonErrorsJobData } from '@cwy/config/contracts';
import {
  findTopicsDueForCommonErrors,
  refreshTopicCommonErrors,
  type CommonErrorsRefreshResult,
} from '@cwy/core';
import { isOpenRouterConfigured } from '@cwy/core/ai';
import { enqueueTopicCommonErrors } from '@cwy/utilities';

export async function processCommonErrorsSweep(): Promise<{ enqueued: number }> {
  if (!isOpenRouterConfigured()) {
    logger.warn('Common-errors sweep skipped: OPENROUTER_API_KEY is not configured');
    return { enqueued: 0 };
  }

  const due = await findTopicsDueForCommonErrors(prisma);
  for (const pair of due) await enqueueTopicCommonErrors(pair);
  logger.info('Common-errors sweep enqueued topics', { enqueued: due.length });
  return { enqueued: due.length };
}

export async function processTopicCommonErrors(
  job: Job<TopicCommonErrorsJobData>,
): Promise<CommonErrorsRefreshResult> {
  const result = await refreshTopicCommonErrors(job.data, { db: prisma });
  logger.info('Common errors refreshed', {
    tenantId: job.data.tenantId,
    conceptKey: job.data.conceptKey,
    ...result,
  });
  return result;
}
