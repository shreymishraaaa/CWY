import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  update: vi.fn(),
  enqueue: vi.fn(),
  rooms: vi.fn(),
  targets: vi.fn(),
  question: vi.fn(),
  sitting: vi.fn(),
  setMarks: vi.fn(),
  invalidate: vi.fn(),
  publish: vi.fn(),
}));
vi.mock('@cwy/db', () => ({
  prisma: {
    attempt: { findFirst: mocks.find, updateMany: mocks.update },
    question: { findUnique: mocks.question },
    studentPaper: { findFirst: mocks.sitting },
  },
}));
vi.mock('@cwy/core', async () => ({
  resolveStudentNames: vi.fn(),
  setQuestionMarks: mocks.setMarks,
  // The real rule: the bucket a teacher's marks give is part of what is tested.
  binForTeacherMarks: (
    await vi.importActual<typeof import('../../../../packages/core/src/binAssignment')>(
      '../../../../packages/core/src/binAssignment',
    )
  ).binForTeacherMarks,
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
  invalidateAssessmentReports: mocks.invalidate,
  isKeyOwnedBy: vi.fn(),
  presignGet: vi.fn(),
  publishExamEvent: mocks.publish,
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
    questionId: 'question',
    attemptIndex: 1,
    secondsTaken: 10,
    reviewReason: 'low_scan_confidence',
    isCorrect: null,
    teacherBin: null,
    teacherMarks: null,
    studentPaper: { paper: { classroom: null } },
  });
  mocks.question.mockResolvedValue({ type: 'SHORT', maxMarks: 2, allocatedSeconds: 60 });
});

describe('resolving a flagged answer', () => {
  it('saves the marks, the bucket they give and the reviewer, then enqueues a tenant-scoped decision', async () => {
    const initial = await mocks.find();
    mocks.find
      .mockReset()
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ ...initial, teacherBin: 'GREEN', teacherMarks: 1.5 });
    const result = await request(app)
      .post('/answer-reviews/attempt/resolve')
      .send({ marks: 1.5, reviewedById: 'forged' });
    expect(result.status).toBe(202);
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { teacherBin: 'GREEN', teacherMarks: 1.5, reviewedById: 'teacher' },
      }),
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

  it('puts an answer given no marks in Pink', async () => {
    const initial = await mocks.find();
    mocks.find
      .mockReset()
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ ...initial, teacherBin: 'PINK', teacherMarks: 0 });
    await request(app).post('/answer-reviews/attempt/resolve').send({ marks: 0 });
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ teacherBin: 'PINK' }) }),
    );
  });

  it('puts marks below the pass mark in Pink, marks and all', async () => {
    // The question is out of 2: its pass mark is 1.
    const initial = await mocks.find();
    mocks.find
      .mockReset()
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ ...initial, teacherBin: 'PINK', teacherMarks: 0.5 });
    await request(app).post('/answer-reviews/attempt/resolve').send({ marks: 0.5 });
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ teacherBin: 'PINK', teacherMarks: 0.5 }),
      }),
    );
  });

  it('does not write when the answer is outside the teacher roster or tenant', async () => {
    mocks.find.mockResolvedValue(null);
    expect(
      (await request(app).post('/answer-reviews/other/resolve').send({ marks: 1 })).status,
    ).toBe(404);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it.each([{ bin: 'BLUE' }, { marks: 'two' }, { marks: 0.3 }, { marks: -1 }])(
    'rejects %o',
    async (body) => {
      expect((await request(app).post('/answer-reviews/attempt/resolve').send(body)).status).toBe(
        400,
      );
      expect(mocks.update).not.toHaveBeenCalled();
    },
  );

  it("refuses more than the question's maximum", async () => {
    const response = await request(app).post('/answer-reviews/attempt/resolve').send({ marks: 3 });
    expect(response.status).toBe(400);
    expect(response.body.error).toContain('out of 2 marks');
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('does not replace marks given by another teacher', async () => {
    mocks.find.mockResolvedValue({
      teacherBin: 'GREEN',
      teacherMarks: 2,
      studentPaper: { paper: { classroom: null } },
    });
    expect(
      (await request(app).post('/answer-reviews/attempt/resolve').send({ marks: 0 })).status,
    ).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('returns a completed same-marks retry without another job', async () => {
    mocks.find.mockResolvedValue({
      teacherBin: 'BLUE',
      teacherMarks: 1,
      reviewedAt: new Date(),
      studentPaper: { paper: { classroom: null } },
    });
    const response = await request(app).post('/answer-reviews/attempt/resolve').send({ marks: 1 });
    expect(response.body.data.resolved).toBe(true);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('keeps archived classrooms read-only', async () => {
    mocks.find.mockResolvedValue({
      studentPaper: { paper: { classroom: { archivedAt: new Date() } } },
    });
    expect(
      (await request(app).post('/answer-reviews/attempt/resolve').send({ marks: 1 })).status,
    ).toBe(409);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});

describe('changing the marks of a graded answer', () => {
  const url = '/student-papers/sitting/questions/question/marks';
  const sitting = {
    id: 'sitting',
    studentId: 'student',
    paperId: 'paper',
    paper: { board: 'CBSE', grade: 'TEN', questionIds: ['question'], classroom: null },
  };

  it("sets the teacher's marks within the teacher's scope, then refreshes the reports", async () => {
    mocks.sitting.mockResolvedValue(sitting);
    mocks.setMarks.mockResolvedValue({ earnedMarks: 1.5 });
    const response = await request(app).post(url).send({ marks: 1.5 });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ earnedMarks: 1.5, markedByTeacher: true });
    expect(mocks.sitting).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: 'sitting', tenantId: 'school' },
            { tenantId: 'school', OR: [{ paperId: 'paper', studentId: { in: ['student'] } }] },
          ],
        },
      }),
    );
    expect(mocks.setMarks).toHaveBeenCalledWith({
      tenantId: 'school',
      studentPaperId: 'sitting',
      questionId: 'question',
      marks: 1.5,
      teacherId: 'teacher',
    });
    expect(mocks.invalidate).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'school', studentPaperId: 'sitting' }),
    );
  });

  it('finds nothing outside the scope or off the paper', async () => {
    mocks.sitting.mockResolvedValue(null);
    expect((await request(app).post(url).send({ marks: 1 })).status).toBe(404);
    mocks.sitting.mockResolvedValue({ ...sitting, paper: { ...sitting.paper, questionIds: [] } });
    expect((await request(app).post(url).send({ marks: 1 })).status).toBe(404);
    expect(mocks.setMarks).not.toHaveBeenCalled();
  });

  it('leaves multiple-choice answers to their key', async () => {
    mocks.sitting.mockResolvedValue(sitting);
    mocks.question.mockResolvedValue({ type: 'MCQ', maxMarks: 1 });
    expect((await request(app).post(url).send({ marks: 1 })).status).toBe(409);
    expect(mocks.setMarks).not.toHaveBeenCalled();
  });

  it('refuses more than the maximum, and an answer that has not been graded', async () => {
    mocks.sitting.mockResolvedValue(sitting);
    expect((await request(app).post(url).send({ marks: 2.5 })).status).toBe(400);
    mocks.setMarks.mockResolvedValue(null);
    expect((await request(app).post(url).send({ marks: 2 })).status).toBe(409);
    expect(mocks.invalidate).not.toHaveBeenCalled();
  });

  it('keeps archived classrooms read-only', async () => {
    mocks.sitting.mockResolvedValue({
      ...sitting,
      paper: { ...sitting.paper, classroom: { archivedAt: new Date() } },
    });
    expect((await request(app).post(url).send({ marks: 1 })).status).toBe(409);
    expect(mocks.setMarks).not.toHaveBeenCalled();
  });
});
