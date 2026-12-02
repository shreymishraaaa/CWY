/**
 * What a written answer earns: the AI's marks scaled by the try that closed the
 * question, or a teacher's marks exactly — and the bucket a teacher's marks put
 * a flagged try in.
 */
import { describe, expect, it, vi } from 'vitest';
import { scaledMarks, type BinColor } from '@cwy/config/contracts';

vi.mock('@cwy/db', () => ({ prisma: {} }));
const { finalizeAttempt } = await import('./finalizeAttempt');
const { binForTeacherMarks } = await import('./binAssignment');

/** A transaction that remembers the result row it was asked to write. */
function fakeTx() {
  const written: { result?: Record<string, unknown> } = {};
  const tx = {
    attempt: { upsert: vi.fn() },
    questionResult: {
      upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => {
        written.result = create;
        return create;
      }),
    },
    taskCard: { upsert: vi.fn() },
  };
  return { tx, written };
}

const base = {
  tenantId: 't',
  studentPaperId: 'sp',
  studentId: 'u',
  questionId: 'q',
  secondsTaken: 30,
  answerMethod: 'SCAN' as const,
  submittedAnswer: null,
  gradedBy: 'ai',
  allocatedSeconds: 60,
  maxMarks: 5,
};

describe('scaledMarks', () => {
  it.each<[BinColor, number, number]>([
    ['GREEN', 4, 4],
    ['PURPLE', 4, 4],
    ['BLUE', 4, 2],
    ['ORANGE', 4, 1],
    ['PINK', 4, 0],
    ['GREEN', 7, 5],
    ['GREEN', -2, 0],
    ['BLUE', 3, 1.5],
  ])('%s with %s awarded of 5 earns %s', (bin, awarded, earned) => {
    expect(scaledMarks(bin, 5, awarded)).toBe(earned);
  });
});

describe('an AI-graded written answer', () => {
  it.each([
    [1, 4, 'GREEN', 4],
    [2, 4, 'BLUE', 2],
    [3, 4, 'ORANGE', 1],
  ])(
    'closing on try %s with %s of 5 lands %s and earns %s',
    async (attemptIndex, awarded, bin, earned) => {
      const { tx, written } = fakeTx();
      const outcome = await finalizeAttempt(
        { ...base, attemptIndex, isCorrect: true, partialMarks: awarded },
        tx as never,
      );
      expect(written.result).toMatchObject({
        finalBin: bin,
        earnedMarks: earned,
        markedById: null,
      });
      expect(outcome.result?.earnedMarks).toBe(earned);
    },
  );

  it('earns nothing when the third try is wrong, whatever partial credit it had', async () => {
    const { tx, written } = fakeTx();
    await finalizeAttempt(
      { ...base, attemptIndex: 3, isCorrect: false, partialMarks: 2 },
      tx as never,
    );
    expect(written.result).toMatchObject({ finalBin: 'PINK', earnedMarks: 0 });
  });

  it('keeps the bucket share for an MCQ, which has no awarded marks', async () => {
    const { tx, written } = fakeTx();
    await finalizeAttempt(
      { ...base, answerMethod: 'OPTION', gradedBy: 'auto', attemptIndex: 2, isCorrect: true },
      tx as never,
    );
    expect(written.result).toMatchObject({ finalBin: 'BLUE', earnedMarks: 2.5 });
  });

  it("earns a teacher's marks exactly, held to the maximum", async () => {
    const { tx, written } = fakeTx();
    await finalizeAttempt(
      {
        ...base,
        gradedBy: 'human',
        attemptIndex: 2,
        isCorrect: true,
        teacherBin: 'BLUE',
        teacherMarks: 4.5,
        markedById: 'teacher',
      },
      tx as never,
    );
    expect(written.result).toMatchObject({
      finalBin: 'BLUE',
      earnedMarks: 4.5,
      markedById: 'teacher',
      markedAt: expect.any(Date),
    });
  });
});

describe("the bucket a teacher's marks give a flagged try", () => {
  // A 5-mark question: its pass mark is 3.5 (70%).
  const at = (attemptIndex: number, marks: number, secondsTaken = 30, maxMarks = 5) =>
    binForTeacherMarks({ marks, maxMarks, attemptIndex, secondsTaken, allocatedSeconds: 60 });

  it('is Pink below the pass mark, at any try', () => {
    expect([at(1, 0), at(2, 0), at(3, 0)]).toEqual(['PINK', 'PINK', 'PINK']);
    expect([at(1, 3), at(2, 3.4), at(3, 1)]).toEqual(['PINK', 'PINK', 'PINK']);
  });

  it('is where a right answer at that try lands, at or above the pass mark', () => {
    expect(at(1, 3.5)).toBe('GREEN');
    expect(at(1, 5, 90)).toBe('PURPLE');
    expect(at(2, 4)).toBe('BLUE');
    expect(at(3, 5)).toBe('ORANGE');
  });

  it('holds a 1-mark question to all of it, and a 2-mark one to half', () => {
    expect(at(1, 0.5, 30, 1)).toBe('PINK');
    expect(at(1, 1, 30, 1)).toBe('GREEN');
    expect(at(1, 0.5, 30, 2)).toBe('PINK');
    expect(at(1, 1, 30, 2)).toBe('GREEN');
  });
});
