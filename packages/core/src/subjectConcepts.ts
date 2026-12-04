/**
 * The sub-topics a question in one subject can be filed under.
 *
 * In core rather than the API because two processes need the same answer: the
 * paper editor's routes (a teacher's, and the platform's) and the worker's
 * extraction job, which tags every row it reads before anyone opens the draft.
 * One query, so "the concepts of a subject" cannot mean two things.
 */
import { prisma, UPLOAD_UNIT_NAME } from '@cwy/db';
import type { ConceptOption } from '@cwy/config/contracts';

/**
 * Whose sub-topics count.
 *
 * `{ tenantId }` — CWY's shared tree plus that workspace's own, for a paper set
 * inside one school. `'GLOBAL'` — CWY's shared tree only, for a paper set for
 * every school: a question published GLOBAL must not be filed under a node only
 * one workspace can see.
 */
export type ConceptScope = { tenantId: string } | 'GLOBAL';

/**
 * Every real sub-topic of the subject, in syllabus order.
 *
 * "Real" excludes the 'Uploaded papers' unit: those sub-topics are concept
 * labels from somebody's past paper, not syllabus, and a new question tagged
 * with one would be filed under that old test.
 */
export async function subjectConcepts(
  subjectId: string,
  scope: ConceptScope,
): Promise<ConceptOption[]> {
  const visible =
    scope === 'GLOBAL'
      ? { visibility: 'GLOBAL' as const }
      : { OR: [{ visibility: 'GLOBAL' as const }, { ownerTenantId: scope.tenantId }] };
  const rows = await prisma.subTopic.findMany({
    where: {
      ...visible,
      topic: { subjectId, unit: { name: { not: UPLOAD_UNIT_NAME } } },
    },
    select: {
      id: true,
      name: true,
      topic: { select: { id: true, name: true, unit: { select: { id: true, name: true } } } },
    },
    orderBy: [{ topic: { unit: { order: 'asc' } } }, { topic: { order: 'asc' } }, { order: 'asc' }],
  });
  return rows.map((row) => ({
    subtopicId: row.id,
    name: row.name,
    chapterId: row.topic.id,
    chapterName: row.topic.name,
    unitId: row.topic.unit.id,
    unitName: row.topic.unit.name,
  }));
}
