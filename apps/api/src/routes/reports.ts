import { Router } from 'express';
import { getOrSetReport } from '@cwy/utilities';
import { computeEffort, reportService } from '@cwy/core';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { canAccessPaper, canAccessStudent, scopeOfStudent } from '../lib/access';
import { fail, ok } from '../lib/envelope';

/**
 * Post-exam reports.
 *
 * All four per-paper reports are Redis-cached for an hour: they are derived
 * entirely from immutable submitted data, so recomputing them on every view is
 * pure waste. The report worker warms these caches on submission, which is why a
 * student usually sees them instantly.
 */
export const reportsRouter: Router = Router();
reportsRouter.use(requireAuth, requireTenantContext);

/** GET /api/v1/reports/:spId/marks-breakdown */
reportsRouter.get(
  '/:spId/marks-breakdown',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    if (!(await canAccessPaper(req, spId))) return fail(res, 403, 'Forbidden.');
    ok(
      res,
      await getOrSetReport(spId, 'marks-breakdown', () =>
        reportService.generateMarksBreakdown(spId),
      ),
    );
  }),
);

/** GET /api/v1/reports/:spId/question-wise */
reportsRouter.get(
  '/:spId/question-wise',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    if (!(await canAccessPaper(req, spId))) return fail(res, 403, 'Forbidden.');
    ok(
      res,
      await getOrSetReport(spId, 'question-wise', () => reportService.generateQuestionWise(spId)),
    );
  }),
);

/** GET /api/v1/reports/:spId/topic-wise */
reportsRouter.get(
  '/:spId/topic-wise',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    if (!(await canAccessPaper(req, spId))) return fail(res, 403, 'Forbidden.');
    ok(res, await getOrSetReport(spId, 'topic-wise', () => reportService.generateTopicWise(spId)));
  }),
);

/** GET /api/v1/reports/:spId/time-analysis */
reportsRouter.get(
  '/:spId/time-analysis',
  asyncHandler(async (req, res) => {
    const spId = param(req, 'spId');
    if (!(await canAccessPaper(req, spId))) return fail(res, 403, 'Forbidden.');
    ok(
      res,
      await getOrSetReport(spId, 'time-analysis', () => reportService.generateTimeAnalysis(spId)),
    );
  }),
);

// ── Student-level reports, mounted at /api/v1/students ──

export const studentReportsRouter: Router = Router();
studentReportsRouter.use(requireAuth, requireTenantContext);

/** GET /api/v1/students/:studentId/progress-dashboard */
studentReportsRouter.get(
  '/:studentId/progress-dashboard',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');

    const tenantId = req.tenant!.id;
    const scope = await scopeOfStudent(tenantId, studentId);
    if (!scope) return fail(res, 400, 'This student has not finished setting up their profile.');

    ok(
      res,
      // Tenant AND scope are part of the cache key, not just the query. Keyed by
      // studentId alone, a scope change would serve the previous cohort's
      // dashboard for the rest of the hour-long TTL — and, now, one workspace's
      // dashboard would be served to the same student in another.
      await getOrSetReport(
        `${tenantId}:${studentId}:${scope.board}:${scope.grade}`,
        'progress-dashboard',
        () =>
          reportService.generateProgressDashboard(tenantId, studentId, scope.board, scope.grade),
      ),
    );
  }),
);

/** GET /api/v1/students/:studentId/effort */
studentReportsRouter.get(
  '/:studentId/effort',
  asyncHandler(async (req, res) => {
    const studentId = param(req, 'studentId');
    if (!(await canAccessStudent(req, studentId))) return fail(res, 403, 'Forbidden.');
    const tenantId = req.tenant!.id;
    const scope = await scopeOfStudent(tenantId, studentId);
    if (!scope) return fail(res, 400, 'This student has not finished setting up their profile.');

    // Computed directly rather than by generating the whole progress dashboard
    // and discarding the rest of it, which is what the old route did.
    ok(res, await computeEffort(tenantId, studentId, scope.board, scope.grade));
  }),
);
