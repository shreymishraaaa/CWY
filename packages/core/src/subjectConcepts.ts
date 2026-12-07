import { prisma, UPLOAD_UNIT_NAME } from '@cwy/db';
import type { ConceptOption } from '@cwy/config/contracts';

export type ConceptScope = { tenantId: string } | 'GLOBAL';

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
