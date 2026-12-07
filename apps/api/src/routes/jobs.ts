import { Router } from 'express';
import { getJobStatus } from '@cwy/utilities';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';

export const jobsRouter: Router = Router();
jobsRouter.use(requireAuth, requireTenantContext);

jobsRouter.get(
  '/:jobId',
  asyncHandler(async (req, res) => {
    const jobId = param(req, 'jobId');
    if (!jobId) return fail(res, 400, 'Invalid job id.');

    const job = await getJobStatus(jobId);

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
