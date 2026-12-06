import { prisma } from '@cwy/db';
import { theoryNoteSchema, type ExamTheoryDTO } from '@cwy/config/contracts';

export async function theoryForSubtopic(subtopicId: string): Promise<ExamTheoryDTO | null> {
  const subtopic = await prisma.subTopic.findUnique({
    where: { id: subtopicId },
    select: {
      name: true,
      conceptKey: true,
      topic: { select: { name: true, conceptKey: true } },
    },
  });
  if (!subtopic) return null;

  const notes = await prisma.theoryNote.findMany({
    where: { conceptKey: { in: [subtopic.conceptKey, subtopic.topic.conceptKey] } },
    select: { level: true, conceptKey: true, content: true },
  });
  const own = notes.find((n) => n.conceptKey === subtopic.conceptKey);
  const topic = notes.find((n) => n.conceptKey === subtopic.topic.conceptKey);
  const chosen = own ?? topic;
  if (!chosen) return null;

  const parsed = theoryNoteSchema.safeParse(chosen.content);
  if (!parsed.success) return null;

  return {
    scope: own ? 'SUBTOPIC' : 'CHAPTER',
    nodeName: own ? subtopic.name : subtopic.topic.name,
    content: parsed.data,
  };
}
