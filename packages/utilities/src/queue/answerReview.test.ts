import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getJob: vi.fn(),
  add: vi.fn(),
  queued: vi.fn(),
  failed: vi.fn(),
}));
vi.mock('bullmq', () => ({
  Queue: class {
    getJob = mocks.getJob;
    add = mocks.add;
  },
}));
vi.mock('@cwy/config', () => ({ env: {}, istDayKey: vi.fn(), logger: {} }));
vi.mock('../redis', () => ({ redisConnectionOptions: () => ({}) }));
vi.mock('../jobs', () => ({ recordJobQueued: mocks.queued, markJobFailed: mocks.failed }));
import { enqueueAnswerReview } from './index';

beforeEach(() => vi.resetAllMocks());

it('exposes a queue failure for retry and reuses the same durable decision', async () => {
  const decision = { tenantId: 'school', attemptId: 'answer' };
  mocks.add.mockRejectedValueOnce(new Error('Redis unavailable'));
  await expect(enqueueAnswerReview(decision)).rejects.toThrow('Redis unavailable');
  expect(mocks.failed).toHaveBeenCalledWith('answer-review__answer', expect.any(String));
  expect(await enqueueAnswerReview(decision)).toBe('answer-review__answer');
  expect(mocks.add).toHaveBeenLastCalledWith(
    'resolve-answer-review',
    decision,
    expect.objectContaining({ jobId: 'answer-review__answer' }),
  );
});

it('keeps an in-flight review and its status intact on a double click', async () => {
  mocks.getJob.mockResolvedValue({ getState: async () => 'active' });
  await enqueueAnswerReview({ tenantId: 'school', attemptId: 'answer' });
  expect(mocks.queued).not.toHaveBeenCalled();
  expect(mocks.add).not.toHaveBeenCalled();
});
