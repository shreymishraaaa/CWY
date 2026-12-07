import type { Job } from 'bullmq';
import { logger } from '@cwy/config';
import type { ReportJobData } from '@cwy/config/contracts';
import { prisma } from '@cwy/db';
import { reportService } from '@cwy/core';
import { getOrSetReport, publishExamEvent } from '@cwy/utilities';

export async function processReportGeneration(job: Job<ReportJobData>): Promise<{ ok: true }> {
  const { tenantId, studentPaperId } = job.data;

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

  await publishExamEvent({
    studentPaperId,
    event: 'report-ready',
    payload: { studentPaperId },
  });

  logger.info('Report generation complete', { studentPaperId });
  return { ok: true };
}
