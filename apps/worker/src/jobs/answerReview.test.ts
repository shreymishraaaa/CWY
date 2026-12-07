import { beforeEach, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import type { AnswerReviewJobData } from '@cwy/config/contracts';

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), invalidate: vi.fn(), publish: vi.fn() }));
vi.mock('@cwy/core', () => ({ resolveAnswerReview: mocks.resolve }));
vi.mock('@cwy/utilities', () => ({
  invalidateAssessmentReports: mocks.invalidate,
  publishExamEvent: mocks.publish,
}));
import { processAnswerReview } from './answerReview';

const job = { data: { tenantId: 'school', attemptId: 'attempt' } } as Job<AnswerReviewJobData>;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.resolve.mockResolvedValue({
    result: { questionId: 'q', finalBin: 'ORANGE', earnedMarks: 1 },
    session: {
      id: 'sitting',
      tenantId: 'school',
      studentId: 'student',
      paperId: 'paper',
      paper: { board: 'CBSE', grade: 'TEN' },
    },
  });
});

it('invalidates existing reports and delivers the saved teacher result', async () => {
  expect(await processAnswerReview(job)).toMatchObject({ finalBin: 'ORANGE' });
  expect(mocks.resolve).toHaveBeenCalledWith('school', 'attempt');
  expect(mocks.invalidate).toHaveBeenCalledWith({
    tenantId: 'school',
    studentId: 'student',
    studentPaperId: 'sitting',
    paperId: 'paper',
    board: 'CBSE',
    grade: 'TEN',
  });
  expect(mocks.publish).toHaveBeenCalledWith({
    studentPaperId: 'sitting',
    event: 'question-graded',
    payload: expect.objectContaining({ finalBin: 'ORANGE' }),
  });
});

it('retries cache failures after the durable grade instead of silently serving old marks', async () => {
  mocks.invalidate.mockRejectedValueOnce(new Error('Redis unavailable'));
  await expect(processAnswerReview(job)).rejects.toThrow('Redis unavailable');
  expect(mocks.publish).not.toHaveBeenCalled();
  await processAnswerReview(job);
  expect(mocks.invalidate).toHaveBeenCalledTimes(2);
  expect(mocks.publish).toHaveBeenCalledOnce();
});
