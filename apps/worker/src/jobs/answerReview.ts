import type { Job } from 'bullmq';
import type { AnswerReviewJobData } from '@cwy/config/contracts';
import { resolveAnswerReview } from '@cwy/core';
import { invalidateAssessmentReports, publishExamEvent } from '@cwy/utilities';

export async function processAnswerReview(job: Job<AnswerReviewJobData>) {
  const { result, session } = await resolveAnswerReview(job.data.tenantId, job.data.attemptId);
  await invalidateAssessmentReports({
    tenantId: session.tenantId,
    studentId: session.studentId,
    studentPaperId: session.id,
    paperId: session.paperId,
    board: session.paper.board,
    grade: session.paper.grade,
  });
  await publishExamEvent({
    studentPaperId: session.id,
    event: 'question-graded',
    payload: result,
  });
  return result;
}
