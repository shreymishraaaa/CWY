import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

export const answeredOneOf = (questionIds: string[]) => ({
  OR: [
    { servedQuestionId: { in: questionIds } },
    { servedQuestionId: null, questionId: { in: questionIds } },
  ],
});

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
