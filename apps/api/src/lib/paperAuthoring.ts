import type { Request, Response } from 'express';
import { prisma, UPLOAD_UNIT_NAME } from '@cwy/db';
import { logger } from '@cwy/config';
import {
  GRADE_LABEL,
  wordLimitFor,
  type Board,
  type ConceptOption,
  type CustomPaperItem,
  type Grade,
  type TeamPart,
} from '@cwy/config/contracts';
import { applyTeamDraft, partsToDraft, tagConcept, type QuestionPlace } from '@cwy/core';
import {
  AiContentRefused,
  GeminiNotConfigured,
  GeminiQuotaExhausted,
  draftTeamParts,
} from '@cwy/core/ai';
import { fail } from './envelope';

/**
 * Server helpers shared by the paper editor's routes (`routes/teacher.ts`) and
 * the authoring routes (`routes/teacherAuthoring.ts`), so "the concepts of a
 * subject", "draft TEAM for a row" and "how an AI failure reads to a teacher"
 * mean one thing in both.
 */

/** Visible to this workspace: CWY's shared content, or its own. */
export const visibleTo = (tenantId: string) => ({
  OR: [{ visibility: 'GLOBAL' as const }, { ownerTenantId: tenantId }],
});

/**
 * Every real sub-topic a question in this subject can be tagged with, in
 * syllabus order.
 *
 * "Real" excludes the 'Uploaded papers' unit: those sub-topics are concept
 * labels from somebody's past paper, not syllabus, and a new question tagged
 * with one would be filed under that old test.
 */
export async function conceptsForSubject(
  tenantId: string,
  subjectId: string,
): Promise<ConceptOption[]> {
  const rows = await prisma.subTopic.findMany({
    where: {
      ...visibleTo(tenantId),
      topic: { subjectId, unit: { name: { not: UPLOAD_UNIT_NAME } } },
    },
    select: { id: true, name: true, topic: { select: { id: true, name: true } } },
    orderBy: [{ topic: { unit: { order: 'asc' } } }, { topic: { order: 'asc' } }, { order: 'asc' }],
  });
  return rows.map((row) => ({
    subtopicId: row.id,
    name: row.name,
    chapterId: row.topic.id,
    chapterName: row.topic.name,
  }));
}

/** Subject · Topic · Sub-topic, as far as the row is tagged. */
export function syllabusLine(
  subjectName: string,
  item: Pick<CustomPaperItem, 'subtopicId' | 'concept'>,
  concepts: readonly ConceptOption[],
): string {
  const tagged = concepts.find((c) => c.subtopicId === item.subtopicId);
  return [subjectName, tagged?.chapterName, tagged?.name ?? (item.concept?.trim() || undefined)]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Draft the asked TEAM parts into one row, then tag it if nobody has.
 *
 * Only blank parts reach the model in "fill" mode, and when nothing is blank no
 * call is made at all — a click on a full row costs nothing.
 */
export async function draftRowTeam(args: {
  board: Board;
  grade: Grade;
  subjectName: string;
  item: CustomPaperItem;
  parts: readonly TeamPart[];
  mode: 'fill' | 'rewrite';
  concepts: readonly ConceptOption[];
}): Promise<CustomPaperItem> {
  const { item } = args;
  const want = partsToDraft(item, args.parts, args.mode);
  let next = item;
  if (want.length > 0) {
    const type = item.type ?? 'SHORT_DESC';
    const draft = await draftTeamParts({
      board: args.board,
      grade: args.grade,
      parts: want,
      syllabus: syllabusLine(args.subjectName, item, args.concepts),
      type,
      marks: item.marks ?? 1,
      wordLimit: wordLimitFor({ type, wordLimit: item.wordLimit }),
      question: item.question,
      options: type === 'MCQ' ? item.options : null,
      correctOptionIdx: type === 'MCQ' ? item.correctOptionIdx : null,
      teacherAnswer: want.includes('A') ? null : item.answer,
    });
    next = applyTeamDraft(item, draft, want, args.mode);
  }
  // Every report groups by sub-topic; a row nobody tagged would fall out of
  // all of them. A guess is not a tag, so only a real match is applied.
  if (!next.subtopicId) {
    const tag = tagConcept(next.question, args.concepts);
    if (tag) next = { ...next, subtopicId: tag.subtopicId, concept: tag.name };
  }
  return next;
}

/** Where a tagged or untagged row sits, for its theory fallback and video search. */
export function placeOf(
  board: Board,
  grade: Grade,
  subjectName: string,
  fallbackChapter: string,
  tagged: ConceptOption | undefined,
  concept: string,
): QuestionPlace {
  return {
    boardLabel: board,
    gradeLabel: GRADE_LABEL[grade],
    subjectName,
    chapterName: tagged?.chapterName ?? fallbackChapter,
    subtopicName: tagged?.name ?? concept,
  };
}

/**
 * How an AI failure reads to a teacher. Never a 500, and never the provider's
 * message: a missing key, a spent quota and a refused input each say what the
 * teacher can do instead.
 */
export function aiFailure(req: Request, res: Response, err: unknown, surface: string): void {
  if (err instanceof GeminiNotConfigured) {
    logger.warn('AI requested but GEMINI_API_KEY is not configured', { surface });
    fail(res, 503, 'AI drafting is not available right now. You can write this part yourself.');
    return;
  }
  if (err instanceof GeminiQuotaExhausted) {
    fail(res, 503, 'AI drafting has hit its daily limit. You can write this part yourself.');
    return;
  }
  if (err instanceof AiContentRefused) {
    fail(res, 422, err.message);
    return;
  }
  logger.error('AI surface failed', {
    surface,
    userId: req.user?.id,
    err: err instanceof Error ? err.message : String(err),
  });
  fail(res, 502, 'The AI could not answer just now. Try again in a minute, or write it yourself.');
}
