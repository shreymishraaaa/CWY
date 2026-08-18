import type { Job } from 'bullmq';
import { logger } from '@cwy/config';
import type { ReportJobData } from '@cwy/config/contracts';
import { prisma } from '@cwy/db';
import { reportService } from '@cwy/core';
import { getOrSetReport, publishExamEvent } from '@cwy/utilities';

/**
 * Report generation, consumed from the queue the submit route enqueues onto.
 *
 * Warms the Redis cache for all four per-paper reports, then publishes
 * `report-ready` so the client can navigate. Warming is why a student usually
 * sees their report instantly rather than waiting on four aggregations.
 *
 * Every write is an idempotent get-or-set, so a re-delivered job is harmless.
 */
export async function processReportGeneration(job: Job<ReportJobData>): Promise<{ ok: true }> {
  const { tenantId, studentPaperId } = job.data;

  // Same guard as the grading job: compare the payload's tenant with the root
  // record before doing the work. Cheaper here (no paid call), but a report
  // warmed under the wrong tenant would populate a cache another workspace's
  // reader could then be served from.
  const session = await prisma.studentPaper.findUnique({
    where: { id: studentPaperId },
    select: { tenantId: true },
  });
  if (!session) throw new Error(`StudentPaper ${studentPaperId} not found for report job`);
  if (session.tenantId !== tenantId) {
    logger.error('report-generation: tenant mismatch; refusing to process', {
      jobId: job.id,
      studentPaperId,
      payloadTenantId: tenantId,
      recordTenantId: session.tenantId,
    });
    throw new Error('Tenant mismatch between report job payload and StudentPaper');
  }

  logger.info('Report generation started', { tenantId, studentPaperId });

  await Promise.all([
    getOrSetReport(studentPaperId, 'marks-breakdown', () =>
      reportService.generateMarksBreakdown(studentPaperId),
    ),
    getOrSetReport(studentPaperId, 'question-wise', () =>
      reportService.generateQuestionWise(studentPaperId),
    ),
    getOrSetReport(studentPaperId, 'topic-wise', () =>
      reportService.generateTopicWise(studentPaperId),
    ),
    getOrSetReport(studentPaperId, 'time-analysis', () =>
      reportService.generateTimeAnalysis(studentPaperId),
    ),
  ]);

  // Reaches every API instance through the Redis relay. The old Socket.IO
  // implementation had no adapter, so this emit never left the worker process and
  // the client only ever found out by polling.
  await publishExamEvent({
    studentPaperId,
    event: 'report-ready',
    payload: { studentPaperId },
  });

  logger.info('Report generation complete', { studentPaperId });
  return { ok: true };
}
