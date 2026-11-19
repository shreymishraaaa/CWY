import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  update: vi.fn(),
  enqueue: vi.fn(),
  rooms: vi.fn(),
  targets: vi.fn(),
}));
vi.mock('@cwy/db', () => ({
  prisma: { attempt: { findFirst: mocks.find, updateMany: mocks.update } },
}));
vi.mock('@cwy/core', async () => ({
  resolveStudentNames: vi.fn(),
  // The real clause builder: it is pure, and the scope is what these tests check.
  answerReviewWhere: (
    await vi.importActual<typeof import('../../../../packages/core/src/tenancy/staffScope')>(
      '../../../../packages/core/src/tenancy/staffScope',
    )
  ).answerReviewWhere,
}));
vi.mock('@cwy/utilities', () => ({
  answerReviewJobId: (id: string) => `review-${id}`,
  enqueueAnswerReview: mocks.enqueue,
  isKeyOwnedBy: vi.fn(),
  presignGet: vi.fn(),
}));
vi.mock('../middleware/tenant', () => ({
  requireCapability: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  requireVerified: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock('../middleware/rateLimit', () => ({
  rateLimit: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock('../lib/teacherScope', () => ({
  readsWholeTenant: () => false,
  heldClassrooms: mocks.rooms,
  readableTargets: mocks.targets,
}));
import { answerReviewsRouter } from './answerReviews';

const app = express();
app.use(express.json());
app.use(((req, _res, next) => {
  req.tenant = { id: 'school' } as NonNullable<typeof req.tenant>;
  req.user = { id: 'teacher' } as NonNullable<typeof req.user>;
  next();
}) satisfies RequestHandler);
app.use(answerReviewsRouter);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rooms.mockResolvedValue([{ id: 'class', studentIds: ['student'] }]);
  mocks.targets.mockResolvedValue([{ paperId: 'paper', classroomId: 'class' }]);
  mocks.find.mockResolvedValue({
    id: 'attempt',
    reviewReason: 'low_scan_confidence',
    isCorrect: null,
    teacherBin: null,
    studentPaper: { paper: { classroom: null } },
  });
});

describe('resolving a flagged answer', () => {
  it('saves the authenticated reviewer and enqueues a tenant-scoped decision', async () => {
    const initial = await mocks.find();
    mocks.find
      .mockReset()
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ ...initial, teacherBin: 'BLUE' });
    const result = await request(app)
      .post('/answer-reviews/attempt/resolve')
      .send({ bin: 'BLUE', reviewedById: 'forged' });
    expect(result.status).toBe(202);
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { teacherBin: 'BLUE', reviewedById: 'teacher' } }),
    );
    expect(mocks.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'attempt',
          studentPaper: {
            tenantId: 'school',
            OR: [{ paperId: 'paper', studentId: { in: ['student'] } }],
          },
        },
      }),
    );
    expect(mocks.enqueue).toHaveBeenCalledWith({ tenantId: 'school', attemptId: 'attempt' });
  });

  it('does not write when the answer is outside the teacher roster or tenant', async () => {
    mocks.find.mockResolvedValue(null);
    expect(
      (await request(app).post('/answer-reviews/other/resolve').send({ bin: 'GREEN' })).status,
    ).toBe(404);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('rejects invented buckets', async () => {
    expect(
      (await request(app).post('/answer-reviews/attempt/resolve').send({ bin: 'YELLOW' })).status,
    ).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('does not replace a decision made by another teacher', async () => {
    mocks.find.mockResolvedValue({
      teacherBin: 'GREEN',
      studentPaper: { paper: { classroom: null } },
    });
    expect(
      (await request(app).post('/answer-reviews/attempt/resolve').send({ bin: 'PINK' })).status,
    ).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('returns a completed same-bin retry without another job', async () => {
    mocks.find.mockResolvedValue({
      teacherBin: 'BLUE',
      reviewedAt: new Date(),
      studentPaper: { paper: { classroom: null } },
    });
    const response = await request(app)
      .post('/answer-reviews/attempt/resolve')
      .send({ bin: 'BLUE' });
    expect(response.body.data.resolved).toBe(true);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('keeps archived classrooms read-only', async () => {
    mocks.find.mockResolvedValue({
      studentPaper: { paper: { classroom: { archivedAt: new Date() } } },
    });
    expect(
      (await request(app).post('/answer-reviews/attempt/resolve').send({ bin: 'GREEN' })).status,
    ).toBe(409);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});
