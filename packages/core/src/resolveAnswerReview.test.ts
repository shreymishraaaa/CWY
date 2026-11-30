import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BinColor } from '@cwy/config/contracts';

const mocks = vi.hoisted(() => ({
  attempt: { findFirst: vi.fn(), updateMany: vi.fn(), upsert: vi.fn() },
  question: { findUniqueOrThrow: vi.fn() },
  questionResult: {
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    upsert: vi.fn(),
    updateMany: vi.fn(),
  },
  taskCard: { upsert: vi.fn() },
}));
vi.mock('@cwy/db', () => ({
  prisma: { ...mocks, $transaction: (fn: (tx: unknown) => unknown) => fn(mocks) },
}));
import { resolveAnswerReview, setQuestionMarks } from './resolveAnswerReview';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.attempt.findFirst.mockResolvedValue({
    id: 'attempt',
    studentPaperId: 'sitting',
    questionId: 'question',
    attemptIndex: 1,
    reviewReason: 'low_scan_confidence',
    teacherBin: 'BLUE',
    reviewedById: 'teacher',
    secondsTaken: 12,
    answerMethod: 'SCAN',
    submittedAnswer: null,
    studentPaper: { id: 'sitting', tenantId: 'school', studentId: 'student', status: 'submitted' },
  });
  mocks.attempt.updateMany.mockResolvedValue({ count: 1 });
  mocks.question.findUniqueOrThrow.mockResolvedValue({ allocatedSeconds: 60, maxMarks: 4 });
  mocks.questionResult.upsert.mockImplementation(async ({ create }) => {
    mocks.questionResult.findUniqueOrThrow.mockResolvedValue(create);
    return create;
  });
});

describe('teacher resolution', () => {
  it.each<[BinColor, number, boolean, boolean]>([
    ['GREEN', 4, false, false],
    ['PURPLE', 4, true, false],
    ['BLUE', 2, false, false],
    ['ORANGE', 1, false, false],
    ['PINK', 0, false, true],
  ])(
    'applies %s with matching marks and card without inventing attempts',
    async (bin, marks, overTime, scaffold) => {
      const attempt = await mocks.attempt.findFirst();
      mocks.attempt.findFirst.mockResolvedValue({ ...attempt, teacherBin: bin });
      const { result } = await resolveAnswerReview('school', 'attempt');
      expect(result).toMatchObject({
        finalBin: bin,
        earnedMarks: marks,
        attemptsUsed: 1,
        overTime,
        scaffoldActive: scaffold,
      });
      expect(mocks.taskCard.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenantId_studentId_questionId: {
              tenantId: 'school',
              studentId: 'student',
              questionId: 'question',
            },
          },
          create: expect.objectContaining({ currentBin: bin, dueDate: expect.any(Date) }),
        }),
      );
      expect(mocks.attempt.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: expect.objectContaining({ gradedBy: 'human', isCorrect: bin !== 'PINK' }),
        }),
      );
    },
  );

  it('replays a completed/concurrently claimed review without resetting the card', async () => {
    mocks.attempt.updateMany.mockResolvedValue({ count: 0 });
    mocks.questionResult.findUnique.mockResolvedValue({ finalBin: 'BLUE', earnedMarks: 2 });
    expect((await resolveAnswerReview('school', 'attempt')).result.finalBin).toBe('BLUE');
    expect(mocks.attempt.upsert).not.toHaveBeenCalled();
    expect(mocks.taskCard.upsert).not.toHaveBeenCalled();
  });

  it('rejects an attempt outside the job tenant before writing', async () => {
    mocks.attempt.findFirst.mockResolvedValue(null);
    await expect(resolveAnswerReview('another-school', 'attempt')).rejects.toThrow('tenant');
    expect(mocks.attempt.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'attempt', studentPaper: { tenantId: 'another-school' } },
      }),
    );
    expect(mocks.attempt.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a job without a persisted teacher choice', async () => {
    mocks.attempt.findFirst.mockResolvedValue({
      reviewReason: 'low_scan_confidence',
      teacherBin: null,
    });
    await expect(resolveAnswerReview('school', 'attempt')).rejects.toThrow('No teacher decision');
    expect(mocks.attempt.updateMany).not.toHaveBeenCalled();
  });
});

describe("a teacher's marks", () => {
  it('earns the marks exactly as given, stamped with who gave them', async () => {
    const attempt = await mocks.attempt.findFirst();
    mocks.attempt.findFirst.mockResolvedValue({
      ...attempt,
      teacherBin: 'GREEN',
      teacherMarks: 2.5,
    });
    const { result } = await resolveAnswerReview('school', 'attempt');
    expect(result).toMatchObject({
      finalBin: 'GREEN',
      earnedMarks: 2.5,
      markedById: 'teacher',
      markedAt: expect.any(Date),
    });
  });

  it('keeps a bucket-only decision made before marks were asked for at its share', async () => {
    const attempt = await mocks.attempt.findFirst();
    mocks.attempt.findFirst.mockResolvedValue({
      ...attempt,
      teacherBin: 'BLUE',
      teacherMarks: null,
    });
    const { result } = await resolveAnswerReview('school', 'attempt');
    expect(result).toMatchObject({ earnedMarks: 2, markedById: null, markedAt: null });
  });

  it('re-marks a graded question in its own workspace only, without touching the card', async () => {
    mocks.questionResult.updateMany.mockResolvedValue({ count: 1 });
    mocks.questionResult.findUniqueOrThrow.mockResolvedValue({ earnedMarks: 3 });
    const input = {
      tenantId: 'school',
      studentPaperId: 'sitting',
      questionId: 'question',
      marks: 3,
      teacherId: 'teacher',
    };
    expect(await setQuestionMarks(input)).toEqual({ earnedMarks: 3 });
    expect(mocks.questionResult.updateMany).toHaveBeenCalledWith({
      where: {
        studentPaperId: 'sitting',
        questionId: 'question',
        studentPaper: { tenantId: 'school' },
      },
      data: { earnedMarks: 3, markedById: 'teacher', markedAt: expect.any(Date) },
    });
    expect(mocks.taskCard.upsert).not.toHaveBeenCalled();
  });

  it('answers null for a question with no result in that workspace', async () => {
    mocks.questionResult.updateMany.mockResolvedValue({ count: 0 });
    expect(
      await setQuestionMarks({
        tenantId: 'another-school',
        studentPaperId: 'sitting',
        questionId: 'question',
        marks: 3,
        teacherId: 'teacher',
      }),
    ).toBeNull();
  });
});
