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

/**
 * Practice-topic common errors, once a night.
 *
 * The SWEEP finds every (tenant, topic) with a wrong practice attempt newer
 * than its last look and fans out one REFRESH per pair, so a pair whose model
 * call fails is retried by itself rather than re-running the night. Topics with
 * nothing new are never enqueued, which keeps the bill proportional to practice.
 *
 * Both halves are idempotent. The refresh jobs carry a per-night natural-key
 * id, so the sweep running twice queues nothing new; and the refresh itself
 * short-circuits on a pair it already looked at in the window and upserts on
 * (tenantId, conceptKey) — see `refreshTopicCommonErrors` in @cwy/core.
 */

export async function processCommonErrorsSweep(): Promise<{ enqueued: number }> {
  // Without a key every refresh would load a topic's attempts only to stop at
  // the model. Say so once instead of once per topic.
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
  // The tenant in the payload is checked against the Tenant row inside the
  // refresh, and every read below it is scoped by that tenant — there is no
  // other record a replayed payload could point across workspaces.
  const result = await refreshTopicCommonErrors(job.data, { db: prisma });
  logger.info('Common errors refreshed', {
    tenantId: job.data.tenantId,
    conceptKey: job.data.conceptKey,
    ...result,
  });
  return result;
}
