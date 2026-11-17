/**
 * Submitting closes every ladder the student left open — as Pink, with a task
 * card — and nothing else. Against an in-memory stand-in for the four tables
 * `finalizeAttempt` touches, so the rule is tested without a database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface AttemptRow {
  studentPaperId: string;
  questionId: string;
  attemptIndex: number;
  isCorrect: boolean | null;
  answerMethod?: string;
  servedQuestionId?: string;
}
interface ResultRow {
  studentPaperId: string;
  questionId: string;
  finalBin: string;
  earnedMarks: number;
  attemptsUsed: number;
  overTime: boolean;
  scaffoldActive: boolean;
}
interface CardRow {
  tenantId: string;
  studentId: string;
  questionId: string;
  currentBin: string;
}

const db = {
  attempts: [] as AttemptRow[],
  results: [] as ResultRow[],
  cards: [] as CardRow[],
  cardWrites: 0,
  journey: 'SAME_QUESTION' as 'SAME_QUESTION' | 'SIMILAR_QUESTIONS',
  /** Opened tries, keyed `questionId:attemptIndex` → the question each shows. */
  rungs: new Map<string, string>(),
};

vi.mock('@cwy/db', () => {
  const tx = {
    attempt: {
      upsert: async ({ create }: { create: AttemptRow }) => {
        const i = db.attempts.findIndex(
          (a) =>
            a.studentPaperId === create.studentPaperId &&
            a.questionId === create.questionId &&
            a.attemptIndex === create.attemptIndex,
        );
        if (i >= 0) db.attempts[i] = { ...db.attempts[i]!, isCorrect: create.isCorrect };
        else db.attempts.push(create);
      },
    },
    questionResult: {
      upsert: async ({ create }: { create: ResultRow }) => {
        db.results = db.results.filter(
          (r) =>
            !(r.studentPaperId === create.studentPaperId && r.questionId === create.questionId),
        );
        db.results.push(create);
        return create;
      },
    },
    taskCard: {
      upsert: async ({ create }: { create: CardRow }) => {
        db.cardWrites += 1;
        db.cards = db.cards.filter(
          (c) =>
            !(
              c.tenantId === create.tenantId &&
              c.studentId === create.studentId &&
              c.questionId === create.questionId
            ),
        );
        db.cards.push(create);
      },
    },
  };
  return {
    prisma: {
      ...tx,
      attempt: {
        ...tx.attempt,
        findMany: async ({ where }: { where: { studentPaperId: string } }) =>
          db.attempts.filter((a) => a.studentPaperId === where.studentPaperId),
      },
      questionResult: {
        ...tx.questionResult,
        findMany: async ({ where }: { where: { studentPaperId: string } }) =>
          db.results.filter((r) => r.studentPaperId === where.studentPaperId),
      },
      question: {
        findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in.map((id) => ({ id, allocatedSeconds: 60, maxMarks: 1 })),
      },
      studentPaper: {
        findUnique: async () => ({ journey: db.journey }),
      },
      ladderRung: {
        findUnique: async ({
          where,
        }: {
          where: {
            studentPaperId_questionId_attemptIndex: { questionId: string; attemptIndex: number };
          };
        }) => {
          const key = where.studentPaperId_questionId_attemptIndex;
          const served = db.rungs.get(`${key.questionId}:${key.attemptIndex}`);
          return served ? { servedQuestionId: served } : null;
        },
      },
      $transaction: async <T>(fn: (t: typeof tx) => Promise<T>) => fn(tx),
    },
  };
});

const { closeOpenLadders } = await import('./finalizeAttempt');

const SITTING = { tenantId: 't_school', studentPaperId: 'sp1', studentId: 'u1' };
const attempt = (questionId: string, attemptIndex: number, isCorrect: boolean | null) =>
  db.attempts.push({ studentPaperId: 'sp1', questionId, attemptIndex, isCorrect });

beforeEach(() => {
  db.attempts = [];
  db.results = [];
  db.cards = [];
  db.cardWrites = 0;
  db.journey = 'SAME_QUESTION';
  db.rungs = new Map();
});

describe('closing open ladders at submit', () => {
  it('closes a question answered wrong with tries left as Pink, and gives it a card', async () => {
    attempt('q_once', 1, false);
    attempt('q_twice', 1, false);
    attempt('q_twice', 2, false);

    expect(await closeOpenLadders(SITTING)).toBe(2);

    const bin = (q: string) => db.results.find((r) => r.questionId === q);
    expect(bin('q_once')).toMatchObject({ finalBin: 'PINK', earnedMarks: 0, attemptsUsed: 2 });
    expect(bin('q_twice')).toMatchObject({ finalBin: 'PINK', earnedMarks: 0, attemptsUsed: 3 });
    // The card is the workspace's, not the person's.
    expect(db.cards).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tenantId: 't_school', questionId: 'q_once', currentBin: 'PINK' }),
        expect.objectContaining({
          tenantId: 't_school',
          questionId: 'q_twice',
          currentBin: 'PINK',
        }),
      ]),
    );
  });

  it('leaves alone a question already closed, one never opened, and one still being graded', async () => {
    attempt('q_done', 1, true);
    db.results.push({
      studentPaperId: 'sp1',
      questionId: 'q_done',
      finalBin: 'GREEN',
      earnedMarks: 1,
      attemptsUsed: 1,
      overTime: false,
      scaffoldActive: false,
    });
    attempt('q_pending', 1, false);
    attempt('q_pending', 2, null);

    expect(await closeOpenLadders(SITTING)).toBe(0);
    expect(db.results.find((r) => r.questionId === 'q_done')?.finalBin).toBe('GREEN');
    expect(db.results.some((r) => r.questionId === 'q_pending')).toBe(false);
    expect(db.cardWrites).toBe(0);
  });

  it('records that the student left the similar question the open try was showing', async () => {
    db.journey = 'SIMILAR_QUESTIONS';
    attempt('q_paper', 1, false);
    db.rungs.set('q_paper:2', 'q_similar_a');

    expect(await closeOpenLadders(SITTING)).toBe(1);
    const closing = db.attempts.find((a) => a.questionId === 'q_paper' && a.attemptIndex === 2);
    expect(closing).toMatchObject({ answerMethod: 'SKIPPED', servedQuestionId: 'q_similar_a' });
    // The result and the card stay on the paper's question.
    expect(db.results.find((r) => r.questionId === 'q_paper')?.finalBin).toBe('PINK');
    expect(db.cards.map((c) => c.questionId)).toEqual(['q_paper']);
  });

  it('is idempotent — a retried submit touches no card twice', async () => {
    attempt('q_once', 1, false);
    await closeOpenLadders(SITTING);
    const writes = db.cardWrites;

    expect(await closeOpenLadders(SITTING)).toBe(0);
    expect(db.cardWrites).toBe(writes);
  });
});
