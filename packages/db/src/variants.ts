/**
 * Similar-question groups — written here, and only here.
 *
 * A `QuestionVariantGroup` holds questions that may stand in for one another at
 * tries 2 and 3 of the attempt ladder. Whatever makes them interchangeable must
 * be true of every member, so this module is the one place a group is formed,
 * and `similarityMismatch` is the one definition of "similar enough".
 */
import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Attempts that ANSWERED one of these questions. `servedQuestionId` says so;
 * an attempt written without it — before the column, or by an old instance
 * mid-deploy — answered its own `questionId`. Nullable until the contract
 * migration backfills and tightens it, so every reader filters through this.
 */
export const answeredOneOf = (questionIds: string[]) => ({
  OR: [
    { servedQuestionId: { in: questionIds } },
    { servedQuestionId: null, questionId: { in: questionIds } },
  ],
});

/** The attributes that must match across a group. */
export interface SimilarityFields {
  subtopicId: string;
  type: string;
  difficulty: string | null;
  maxMarks: number;
  allocatedSeconds: number;
  board: string;
  grade: string;
  visibility: string;
  ownerTenantId: string | null;
}

const SIMILARITY_SELECT = {
  id: true,
  subtopicId: true,
  type: true,
  difficulty: true,
  maxMarks: true,
  allocatedSeconds: true,
  board: true,
  grade: true,
  visibility: true,
  ownerTenantId: true,
} as const;

/**
 * The first attribute on which two questions differ, or null when they may
 * share a group.
 *
 * Sub-topic, type, difficulty, marks and time are the paper flowchart's
 * "same topic, sub-topic, descriptor, difficulty level and marks" — the
 * descriptor today is the type (`QUESTION_DESCRIPTOR`), and time keeps the
 * paper's clock honest. Board and grade keep a group inside one cohort, and
 * visibility with owner keeps one school's questions away from another's.
 */
export function similarityMismatch(a: SimilarityFields, b: SimilarityFields): string | null {
  const keys: (keyof SimilarityFields)[] = [
    'subtopicId',
    'type',
    'difficulty',
    'maxMarks',
    'allocatedSeconds',
    'board',
    'grade',
    'visibility',
    'ownerTenantId',
  ];
  for (const key of keys) {
    if ((a[key] ?? null) !== (b[key] ?? null)) return key;
  }
  return null;
}

/**
 * Put these questions in one new group, the first being the paper's question.
 * Throws — inside the caller's transaction, so nothing is half-written — when
 * any member is not similar to the first, or already belongs to a group.
 *
 * Returns the group id, or null when there is nothing to group.
 */
export async function linkSimilarQuestions(
  db: Db,
  args: { questionIds: string[]; createdBy: string },
): Promise<string | null> {
  const ids = [...new Set(args.questionIds)];
  if (ids.length < 2) return null;
  const rows = await db.question.findMany({
    where: { id: { in: ids } },
    select: { ...SIMILARITY_SELECT, variantGroupId: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const [first, ...rest] = ids.map((id) => {
    const row = byId.get(id);
    if (!row) throw new Error(`linkSimilarQuestions: question ${id} not found`);
    return row;
  });
  for (const row of [first!, ...rest]) {
    if (row.variantGroupId) {
      throw new Error(`linkSimilarQuestions: question ${row.id} is already in a group`);
    }
  }
  for (const row of rest) {
    const mismatch = similarityMismatch(first!, row);
    if (mismatch) {
      throw new Error(
        `linkSimilarQuestions: question ${row.id} differs from ${first!.id} on ${mismatch}`,
      );
    }
  }
  const group = await db.questionVariantGroup.create({
    data: {
      visibility: first!.visibility,
      ownerTenantId: first!.ownerTenantId,
      createdBy: args.createdBy,
    },
    select: { id: true },
  });
  await db.question.updateMany({
    where: { id: { in: ids } },
    data: { variantGroupId: group.id },
  });
  return group.id;
}
