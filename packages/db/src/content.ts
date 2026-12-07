import type { Prisma, PrismaClient, ScaffoldLevel } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

export function conceptKeysOf(nodes: Iterable<{ conceptKey: string }>): string[] {
  return [...new Set([...nodes].map((node) => node.conceptKey))];
}

export function questionsUnderWhere(
  subtopics: Iterable<{ conceptKey: string }>,
): Prisma.QuestionWhereInput {
  return { conceptKey: { in: conceptKeysOf(subtopics) } };
}

export function sameConceptWhere(
  subtopics: Iterable<{ conceptKey: string }>,
): Prisma.SubTopicWhereInput {
  return { conceptKey: { in: conceptKeysOf(subtopics) } };
}

export async function subtopicConcepts(
  db: Db,
  ids: readonly string[],
): Promise<{ id: string; conceptKey: string }[]> {
  if (ids.length === 0) return [];
  return db.subTopic.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { id: true, conceptKey: true },
  });
}

export async function frequencyByConcept(
  db: Db,
  subtopics: Iterable<{ conceptKey: string }>,
  where: Prisma.QuestionWhereInput = {},
): Promise<Map<string, number>> {
  const keys = conceptKeysOf(subtopics);
  if (keys.length === 0) return new Map();
  const rows = await db.question.groupBy({
    by: ['conceptKey'],
    where: { AND: [where, { conceptKey: { in: keys } }] },
    _sum: { frequencyCount: true },
  });
  return new Map(rows.map((row) => [row.conceptKey, row._sum.frequencyCount ?? 0]));
}

export function onePerScaffoldLevel<
  T extends Pick<ScaffoldLevel, 'subtopicId' | 'level' | 'board' | 'grade' | 'updatedAt'>,
>(rows: readonly T[], preferSubtopicId?: string): T[] {
  const best = new Map<string, T>();
  for (const row of rows) {
    const key = `${row.level}\u0000${row.board}\u0000${row.grade}`;
    const held = best.get(key);
    const rowOwn = row.subtopicId === preferSubtopicId;
    const heldOwn = held?.subtopicId === preferSubtopicId;
    if (
      !held ||
      (rowOwn && !heldOwn) ||
      (rowOwn === heldOwn && row.updatedAt.getTime() > held.updatedAt.getTime())
    ) {
      best.set(key, row);
    }
  }
  return [...best.values()].sort((a, b) => a.level - b.level);
}

export async function scaffoldLevelsOf(
  db: Db,
  subtopicId: string,
  cohort: { board?: string; grade?: string } = {},
): Promise<ScaffoldLevel[]> {
  const subtopic = await db.subTopic.findUnique({
    where: { id: subtopicId },
    select: { conceptKey: true },
  });
  if (!subtopic) return [];
  const rows = await db.scaffoldLevel.findMany({
    where: {
      subtopic: { conceptKey: subtopic.conceptKey },
      ...(cohort.board ? { board: cohort.board } : {}),
      ...(cohort.grade ? { grade: cohort.grade } : {}),
    },
  });
  return onePerScaffoldLevel(rows, subtopicId);
}

export async function resourcePicksOf(
  db: Db,
  tenantId: string,
  subtopicIds: readonly string[],
  kind?: 'VIDEO' | 'PRACTICE',
): Promise<Map<string, { kind: 'VIDEO' | 'PRACTICE'; url: string }[]>> {
  const subtopics = await subtopicConcepts(db, subtopicIds);
  if (subtopics.length === 0) return new Map();
  const rows = await db.teacherResourcePick.findMany({
    where: { tenantId, ...(kind ? { kind } : {}), subtopic: sameConceptWhere(subtopics) },
    orderBy: { createdAt: 'asc' },
    select: { kind: true, url: true, subtopic: { select: { conceptKey: true } } },
  });
  const byConcept = new Map<string, { kind: 'VIDEO' | 'PRACTICE'; url: string }[]>();
  for (const row of rows) {
    const list = byConcept.get(row.subtopic.conceptKey) ?? [];
    if (!list.some((p) => p.kind === row.kind && p.url === row.url)) {
      list.push({ kind: row.kind, url: row.url });
    }
    byConcept.set(row.subtopic.conceptKey, list);
  }
  const out = new Map<string, { kind: 'VIDEO' | 'PRACTICE'; url: string }[]>();
  for (const subtopic of subtopics) {
    const picks = byConcept.get(subtopic.conceptKey);
    if (picks) out.set(subtopic.id, picks);
  }
  return out;
}

export async function topicsOfYearByConcept(
  db: Db,
  academicYearId: string,
  conceptKeys: Iterable<string>,
): Promise<Map<string, { id: string; name: string; subjectId: string }>> {
  const keys = [...new Set(conceptKeys)];
  if (keys.length === 0) return new Map();
  const rows = await db.topic.findMany({
    where: { conceptKey: { in: keys }, subject: { academicYearId } },
    select: { id: true, name: true, subjectId: true, conceptKey: true },
  });
  return new Map(rows.map(({ conceptKey, ...topic }) => [conceptKey, topic]));
}
