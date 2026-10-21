import type { Request, Response } from 'express';
import { logger } from '@cwy/config';
import {
  gradeLabel,
  isEnabledQuestionType,
  wordLimitFor,
  type Board,
  type ConceptOption,
  type CustomPaperItem,
  type Grade,
  type TeamPart,
} from '@cwy/config/contracts';
import {
  applyTeamDraft,
  partsToDraft,
  questionTypeFor,
  subjectConcepts,
  tagConcept,
  type QuestionPlace,
} from '@cwy/core';
import {
  AiContentRefused,
  OpenRouterNotConfigured,
  OpenRouterQuotaExhausted,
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
  // One query, in core, because the extraction worker tags with the same list.
  return subjectConcepts(subjectId, { tenantId });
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

/** A draft's stored rows, in the editor's shape. Old extractions stored one `hint`. */
export function editorItems(raw: unknown): CustomPaperItem[] {
  const stored = Array.isArray(raw)
    ? (raw as unknown as Array<CustomPaperItem & { hint?: string }>)
    : [];
  return stored.map(({ hint, ...item }) => ({
    ...item,
    lightHint: item.lightHint || hint || '',
    strongHint: item.strongHint || '',
  }));
}

/** Blank options dropped, and the correct choice re-found by its text among the rest. */
export function normalizeMcqItem<
  T extends { options?: string[] | null; correctOptionIdx?: number | null },
>(item: T): T {
  if (!Array.isArray(item.options)) return item;
  const originalOptions = item.options;
  const options = originalOptions.map((option) => option.trim()).filter(Boolean);
  const selectedOption =
    item.correctOptionIdx !== null && item.correctOptionIdx !== undefined
      ? originalOptions[item.correctOptionIdx]?.trim()
      : undefined;
  return {
    ...item,
    options,
    correctOptionIdx: selectedOption ? options.indexOf(selectedOption) : null,
  };
}

/**
 * A draft's rows as they will be published, or the sentence that says why
 * they cannot be. One rule for every paper a person publishes — a teacher's
 * for her class, an operator's for every school — so "ready to publish"
 * cannot mean two things: text and an answer on every row, two options and a
 * marked choice on every MCQ, and only the question types a paper may carry.
 */
export function publishableItems(
  raw: unknown,
): { ok: true; items: CustomPaperItem[] } | { ok: false; error: string } {
  const items = editorItems(raw)
    .map(normalizeMcqItem)
    // An MCQ's answer IS its marked option; a teacher who ticked the option
    // and left the Answer box blank has still said what the answer is.
    .map((item) =>
      item.type === 'MCQ' && !item.answer?.trim() && item.correctOptionIdx != null
        ? { ...item, answer: item.options?.[item.correctOptionIdx] ?? '' }
        : item,
    )
    .sort((a, b) => a.index - b.index);
  if (items.length === 0) return { ok: false, error: 'This paper has no questions to publish.' };
  const bad = items
    .filter((item) => !item.question?.trim() || !item.answer?.trim())
    .map((item) => item.index);
  if (bad.length) {
    return {
      ok: false,
      error: `Questions ${bad.join(', ')} are missing text or an answer — fix them before publishing.`,
    };
  }
  const badMcq = items
    .filter((item) => {
      if (item.type !== 'MCQ') return false;
      const options = Array.isArray(item.options)
        ? item.options.filter((option) => option.trim().length > 0)
        : [];
      return (
        options.length < 2 || item.correctOptionIdx === null || item.correctOptionIdx === undefined
      );
    })
    .map((item) => item.index);
  if (badMcq.length) {
    return {
      ok: false,
      error: `Questions ${badMcq.join(', ')} need at least two options and a correct choice.`,
    };
  }
  // Papers carry MCQs only, for now. Typed by the same rule publish uses, so a
  // row the editor showed as written cannot slip through as one.
  const notOffered = items
    .filter((item) => !isEnabledQuestionType(questionTypeFor(item)))
    .map((item) => item.index);
  if (notOffered.length) {
    return {
      ok: false,
      error: `Questions ${notOffered.join(', ')} are written-answer questions. Papers are multiple choice only for now — change them to multiple choice or remove them.`,
    };
  }
  return { ok: true, items };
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
    gradeLabel: gradeLabel(grade),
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
  if (err instanceof OpenRouterNotConfigured) {
    logger.warn('AI requested but OPENROUTER_API_KEY is not configured', { surface });
    fail(res, 503, 'AI drafting is not available right now. You can write this part yourself.');
    return;
  }
  if (err instanceof OpenRouterQuotaExhausted) {
    fail(res, 503, 'AI drafting is temporarily unavailable. You can write this part yourself.');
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
