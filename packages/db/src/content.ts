/**
 * Content → curriculum, across academic years — resolved here, and only here.
 *
 * A new academic year is a CLONE of the tree: new Subject/Unit/Topic/SubTopic
 * rows with new ids and `key`s, the same `conceptKey`s. Content is not copied.
 * A question stays filed under the sub-topic row it was authored against
 * (`Question.subtopicId`), and so do scaffold levels and a school's resource
 * picks. So a read that joins content to the tree BY ROW ID finds nothing the
 * moment its reader is on a cloned year — a school that rolled over saw every
 * topic with no questions, and an empty scaffold picker.
 *
 * Every read that connects content to the tree therefore goes through
 * `conceptKey`: the reader names the nodes of THEIR year (from the
 * `offered*Where` family), and the content is whatever any year filed under the
 * same concept. One `in` list per request, never a query per node. Writes are
 * unchanged — a question is still filed under the node it was authored against.
 *
 * A concept is unique within one year (`key` is unique and is the conceptKey
 * plus the year), so a reader confined to one year's nodes reaches each question
 * exactly once, however many years carry its concept.
 */
import type { Prisma, PrismaClient, ScaffoldLevel } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/** The distinct concepts of a set of curriculum nodes, in first-seen order. */
export function conceptKeysOf(nodes: Iterable<{ conceptKey: string }>): string[] {
  return [...new Set([...nodes].map((node) => node.conceptKey))];
}

/**
 * Questions filed under ANY year's copy of these sub-topics.
 *
 * `Question.conceptKey` is its sub-topic's, written with it, so this is a plain
 * indexed column filter rather than a join. AND it with the caller's own
 * board/grade, visibility and type filters — it replaces only the tree join.
 */
export function questionsUnderWhere(
  subtopics: Iterable<{ conceptKey: string }>,
): Prisma.QuestionWhereInput {
  return { conceptKey: { in: conceptKeysOf(subtopics) } };
}

/**
 * Sub-topic rows, in any year, that are the same concept as these — for content
 * keyed by `subtopicId` with no conceptKey of its own (ScaffoldLevel,
 * TeacherResourcePick), as a relation filter: `{ subtopic: sameConceptWhere(…) }`.
 */
export function sameConceptWhere(
  subtopics: Iterable<{ conceptKey: string }>,
): Prisma.SubTopicWhereInput {
  return { conceptKey: { in: conceptKeysOf(subtopics) } };
}

/**
 * The sub-topic rows behind ids a client sent, with their concepts.
 *
 * For routes addressed by a sub-topic id, which may be any year's: a picker
 * hands out the reader's year, but a report, a task card or a wrong attempt
 * hands out the question's own `subtopicId`. Unknown ids are simply absent.
 */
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

/**
 * Summed `frequencyCount` (past-paper weightage) per concept, over the
 * questions under these sub-topics. One grouped query; a concept with no
 * questions is absent, which callers read as 0.
 */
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

/**
 * One row per (level, board, grade) out of scaffold levels gathered across
 * years. Authored content is per sub-topic ROW, so the same concept can carry
 * a level in two years once someone authors the new year's; the row on the
 * sub-topic the reader asked for wins, then the most recently edited. Pure.
 */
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

/**
 * The scaffold levels of the concept behind one sub-topic id (any year's), for
 * a cohort, one per level. Empty when the id is unknown.
 */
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

/**
 * A school's resource picks for sub-topics, by concept, keyed by the ids the
 * caller passed. A pick made against last year's row of a sub-topic is still a
 * pick for it this year. Duplicate links (the same URL picked in two years) are
 * listed once, oldest first.
 */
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

/**
 * One academic year's topics (chapters) for a set of concepts — how a result
 * recorded against any year's question is attributed to the topic its reader
 * sees. A concept the year does not carry (a dropped chapter, a teacher's
 * uploaded-paper unit, which is never cloned) is absent; callers fall back to
 * the question's own topic.
 */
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
