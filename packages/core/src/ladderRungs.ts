import type { AttemptJourney } from '@cwy/config/contracts';
import { ENABLED_QUESTION_TYPES } from '@cwy/config/contracts';
import { answeredOneOf, prisma, visibleTo, type Prisma, type PrismaClient } from '@cwy/db';

type Db = PrismaClient | Prisma.TransactionClient;

export const NEW_SITTING_JOURNEY: AttemptJourney = 'SIMILAR_QUESTIONS';

function stableHash(text: string): number {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  return hash;
}

export interface RungKey {
  tenantId: string;
  studentId: string;
  studentPaperId: string;
  questionId: string;
  attemptIndex: number;
}

export async function pickSimilarQuestion(db: Db, key: RungKey): Promise<string | null> {
  const [question, sitting] = await Promise.all([
    db.question.findUnique({
      where: { id: key.questionId },
      select: { variantGroupId: true },
    }),
    db.studentPaper.findUnique({
      where: { id: key.studentPaperId },
      select: {
        paper: { select: { questionIds: true } },
        rungs: { select: { servedQuestionId: true } },
      },
    }),
  ]);
  if (!question?.variantGroupId || !sitting) return null;

  const excluded = [
    ...sitting.paper.questionIds,
    ...sitting.rungs.map((rung) => rung.servedQuestionId),
  ];
  const pool = await db.question.findMany({
    where: {
      variantGroupId: question.variantGroupId,
      id: { notIn: excluded },
      type: { in: [...ENABLED_QUESTION_TYPES] },
      ...visibleTo(key.tenantId),
    },
    select: { id: true },
  });
  if (pool.length === 0) return null;

  const poolIds = pool.map((row) => row.id);
  const [answered, practised] = await Promise.all([
    db.attempt.findMany({
      where: {
        ...answeredOneOf(poolIds),
        studentPaper: { tenantId: key.tenantId, studentId: key.studentId },
      },
      select: { questionId: true, servedQuestionId: true, createdAt: true },
    }),
    db.practiceResult.findMany({
      where: { tenantId: key.tenantId, studentId: key.studentId, questionId: { in: poolIds } },
      select: { questionId: true, createdAt: true },
    }),
  ]);
  const lastSeen = new Map<string, number>();
  const see = (id: string | null, at: Date) => {
    if (!id) return;
    lastSeen.set(id, Math.max(lastSeen.get(id) ?? 0, at.getTime()));
  };
  for (const row of answered) see(row.servedQuestionId ?? row.questionId, row.createdAt);
  for (const row of practised) see(row.questionId, row.createdAt);

  const seed = `${key.studentPaperId}:${key.questionId}:${key.attemptIndex}`;
  const ranked = [...poolIds].sort((a, b) => {
    const seenA = lastSeen.get(a) ?? -1;
    const seenB = lastSeen.get(b) ?? -1;
    if (seenA !== seenB) return seenA - seenB;
    return stableHash(`${seed}:${a}`) - stableHash(`${seed}:${b}`);
  });
  return ranked[0] ?? null;
}

export interface OpenedRung {
  servedQuestionId: string;
  similar: boolean;
}

export async function openRung(db: Db, key: RungKey): Promise<OpenedRung> {
  const where = {
    studentPaperId_questionId_attemptIndex: {
      studentPaperId: key.studentPaperId,
      questionId: key.questionId,
      attemptIndex: key.attemptIndex,
    },
  };
  const existing = await db.ladderRung.findUnique({ where, select: { servedQuestionId: true } });
  if (existing) {
    return {
      servedQuestionId: existing.servedQuestionId,
      similar: existing.servedQuestionId !== key.questionId,
    };
  }

  const picked = (await pickSimilarQuestion(db, key)) ?? key.questionId;
  await db.ladderRung.createMany({
    data: [
      {
        studentPaperId: key.studentPaperId,
        questionId: key.questionId,
        attemptIndex: key.attemptIndex,
        servedQuestionId: picked,
      },
    ],
    skipDuplicates: true,
  });
  const { servedQuestionId } = await db.ladderRung.findUniqueOrThrow({
    where,
    select: { servedQuestionId: true },
  });
  return { servedQuestionId, similar: servedQuestionId !== key.questionId };
}

export async function servedQuestionIdFor(
  args: {
    studentPaperId: string;
    questionId: string;
    attemptIndex: number;
    journey: AttemptJourney;
  },
  db: Db = prisma,
): Promise<string | null> {
  if (args.attemptIndex <= 1 || args.journey === 'SAME_QUESTION') return args.questionId;
  const rung = await db.ladderRung.findUnique({
    where: {
      studentPaperId_questionId_attemptIndex: {
        studentPaperId: args.studentPaperId,
        questionId: args.questionId,
        attemptIndex: args.attemptIndex,
      },
    },
    select: { servedQuestionId: true },
  });
  return rung?.servedQuestionId ?? null;
}
