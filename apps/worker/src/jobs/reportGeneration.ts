import type { Job } from 'bullmq';
import { logger } from '@cwy/config';
import type { ReportJobData } from '@cwy/config/contracts';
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
  const { studentPaperId } = job.data;
  logger.info('Report generation started', { studentPaperId });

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
