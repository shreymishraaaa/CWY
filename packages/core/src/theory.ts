/**
 * Which theory note a question gets.
 *
 * The sub-topic's own note when it has one; otherwise its topic's, which covers
 * every sub-topic beneath it that has none. Looked up by `conceptKey`, so a note
 * uploaded in one academic year keeps answering after the tree is cloned into
 * the next.
 *
 * Read-only and unguarded: WHEN a student may see this is the attempt ladder's
 * decision, made by the caller — see the exam's theory route.
 */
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

  // Stored notes were validated on upload; re-parsing keeps a row written by
  // anything else (a hand-run script, a future format) off a student's screen
  // rather than rendering half of it.
  const parsed = theoryNoteSchema.safeParse(chosen.content);
  if (!parsed.success) return null;

  return {
    scope: own ? 'SUBTOPIC' : 'CHAPTER',
    nodeName: own ? subtopic.name : subtopic.topic.name,
    content: parsed.data,
  };
}
