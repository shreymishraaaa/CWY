import { Router } from 'express';
import { getJobStatus } from '@cwy/utilities';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';

/**
 * Async job polling — the bounded fallback when SSE is unavailable or keeps
 * disconnecting.
 *
 * Reads the `Job` table rather than interrogating BullMQ. Three reasons that
 * matters: status survives Redis evicting a completed job, any API instance can
 * answer, and it removes a Redis round-trip from a hot poll loop. The response
 * shape is unchanged, so the client's existing poller needs no edit.
 */
export const jobsRouter: Router = Router();
jobsRouter.use(requireAuth, requireTenantContext);

/** GET /api/v1/jobs/:jobId */
jobsRouter.get(
  '/:jobId',
  asyncHandler(async (req, res) => {
    const jobId = param(req, 'jobId');
    if (!jobId) return fail(res, 400, 'Invalid job id.');

    const job = await getJobStatus(jobId);

    // Ownership. A 404 rather than a 403 for someone else's job: the existence of
    // another student's grading job is itself not theirs to learn.
    if (!job || job.studentId !== req.user!.id || job.tenantId !== req.tenant!.id) {
      return fail(res, 404, 'Job not found.');
    }

    ok(res, {
      jobId: job.jobId,
      state: job.state,
      result: job.state === 'completed' ? (job.result ?? null) : null,
      ...(job.state === 'failed' ? { error: 'Grading failed. Please try again.' } : {}),
    });
  }),
);
