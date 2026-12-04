import type { Request, Response } from 'express';
import { istDayKey, logger } from '@cwy/config';
import {
  MARKING_SCHEME_REQUEST_BUDGET_MS,
  SIMILAR_PER_QUESTION,
  isEnabledQuestionType,
  lacksMarkingScheme,
  questionVideoQueries,
  similarQuestionProblem,
  storedVideos,
  wordLimitFor,
  type Board,
  type ConceptOption,
  type CustomPaperItem,
  type Grade,
  type MarkingStepDTO,
  type QuestionType,
  type TeamPart,
  type VideoDTO,
} from '@cwy/config/contracts';
import { linkSimilarQuestions, prisma, type Prisma } from '@cwy/db';
import {
  allFigures,
  applyTeamDraft,
  choicesApart,
  itemInSourceNotation,
  partsToDraft,
  placeOf,
  questionFieldsFromItem,
  questionTypeFor,
  similarAsItem,
  subjectConcepts,
  tagConcept,
  figureMediaFor,
  questionPictureStore,
  type QuestionPlace,
} from '@cwy/core';
import {
  AiContentRefused,
  OpenRouterNotConfigured,
  OpenRouterQuotaExhausted,
  draftMarkingSchemes,
  draftSimilarQuestions,
  draftTeamParts,
} from '@cwy/core/ai';
import { consumeDailyQuota, findQuestionVideos, isYouTubeConfigured } from '@cwy/utilities';
import { fail } from './envelope';

export { placeOf };

export async function conceptsForSubject(
  tenantId: string,
  subjectId: string,
): Promise<ConceptOption[]> {
  return subjectConcepts(subjectId, { tenantId });
}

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

export async function draftRowTeam(args: {
  board: Board;
  grade: Grade;
  subjectName: string;
  item: CustomPaperItem;
  parts: readonly TeamPart[];
  mode: 'fill' | 'rewrite';
  concepts: readonly ConceptOption[];
  pdfKey?: string | null;
}): Promise<CustomPaperItem> {
  const { item } = args;
  const want = partsToDraft(item, args.parts, args.mode);
  let next = item;
  if (want.length > 0) {
    const type = item.type ?? 'SHORT_DESC';
    const draft = await draftTeamParts({
      ...allFigures(await figureMediaFor(item, { pdfKey: args.pdfKey })),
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
  if (!next.subtopicId) {
    const tag = tagConcept(next.question, args.concepts);
    if (tag) next = { ...next, subtopicId: tag.subtopicId, concept: tag.name };
  }
  return next;
}

export async function draftRowSchemes(args: {
  board: Board;
  grade: Grade;
  subjectName: string;
  items: readonly CustomPaperItem[];
  index?: number;
}): Promise<{ asked: number[]; schemes: Map<number, MarkingStepDTO[]> }> {
  const asked = args.items.filter((item) => {
    const type = rowType(item);
    return args.index === undefined
      ? lacksMarkingScheme({ ...item, type })
      : item.index === args.index && type !== 'MCQ' && Boolean(item.question?.trim());
  });
  if (asked.length === 0) return { asked: [], schemes: new Map() };

  const schemes = await draftMarkingSchemes({
    board: args.board,
    grade: args.grade,
    subjectName: args.subjectName,
    sources: asked.map((item) => ({
      index: item.index,
      type: rowType(item),
      marks: item.marks ?? null,
      question: item.question,
      answer: item.answer ?? '',
    })),
    deadline: Date.now() + MARKING_SCHEME_REQUEST_BUDGET_MS,
  });
  return { asked: asked.map((item) => item.index), schemes };
}

const rowType = (item: CustomPaperItem): QuestionType => item.type ?? questionTypeFor(item);

export function withDraftedSchemes(
  items: readonly CustomPaperItem[],
  schemes: ReadonlyMap<number, MarkingStepDTO[]>,
  onlyMissing: boolean,
): { items: CustomPaperItem[]; written: number } {
  let written = 0;
  const next = items.map((item) => {
    const scheme = schemes.get(item.index);
    if (!scheme || rowType(item) === 'MCQ') return item;
    if (onlyMissing && !lacksMarkingScheme({ ...item, type: rowType(item) })) return item;
    written += 1;
    const aiDrafted: TeamPart[] = [...new Set<TeamPart>([...(item.aiDrafted ?? []), 'A'])];
    return { ...item, markingScheme: scheme, aiDrafted };
  });
  return { items: next, written };
}

export function editorItems(raw: unknown): CustomPaperItem[] {
  const stored = Array.isArray(raw)
    ? (raw as unknown as Array<CustomPaperItem & { hint?: string }>)
    : [];
  return stored.map(({ hint, ...item }) =>
    itemInSourceNotation(
      choicesApart({
        ...item,
        lightHint: item.lightHint || hint || '',
        strongHint: item.strongHint || '',
        ...(item.videos === undefined ? {} : { videos: storedVideos(item.videos) }),
        similar: item.similar?.map((similar) => choicesApart(similar)),
      }),
    ),
  );
}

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

export function publishableItems(
  raw: unknown,
): { ok: true; items: CustomPaperItem[] } | { ok: false; error: string } {
  const items = editorItems(raw)
    .map(normalizeMcqItem)
    .map((item) =>
      item.type === 'MCQ' && !item.answer?.trim() && item.correctOptionIdx != null
        ? { ...item, answer: item.options?.[item.correctOptionIdx] ?? '' }
        : item,
    )
    .map((item) => ({
      ...item,
      similar: (item.similar ?? []).slice(0, SIMILAR_PER_QUESTION).map((similar) => {
        const fixed = normalizeMcqItem(similar);
        return fixed.options?.length && !fixed.answer?.trim() && fixed.correctOptionIdx != null
          ? { ...fixed, answer: fixed.options[fixed.correctOptionIdx] ?? '' }
          : fixed;
      }),
    }))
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
  const notOffered = items
    .filter((item) => !isEnabledQuestionType(questionTypeFor(item)))
    .map((item) => item.index);
  if (notOffered.length) {
    return {
      ok: false,
      error: `Questions ${notOffered.join(', ')} use unsupported question types. Change their type or remove them.`,
    };
  }
  const badSimilar = items.flatMap((item) => {
    const type = questionTypeFor(item);
    return (item.similar ?? []).flatMap((similar, i) => {
      const problem = similarQuestionProblem(
        { type, question: item.question, options: item.options ?? null, images: item.images },
        similar,
      );
      return problem ? [`Q${item.index} (${ordinal(i + 1)}) ${problem}`] : [];
    });
  });
  if (badSimilar.length) {
    return {
      ok: false,
      error: `Some similar questions need fixing before publishing: ${badSimilar.join('; ')}. Fix or remove them.`,
    };
  }
  return { ok: true, items };
}

const SIMILAR_ROW_BUDGET_MS = 90_000;

export async function draftRowSimilar(args: {
  board: Board;
  grade: Grade;
  subjectId: string | null;
  item: CustomPaperItem;
  pdfKey?: string | null;
  owner: { tenantId: string; userId: string };
}): Promise<CustomPaperItem | null> {
  const { item } = args;
  const subject = args.subjectId
    ? await prisma.subject.findUnique({
        where: { id: args.subjectId },
        select: { slug: true, name: true },
      })
    : null;
  const drafted = await draftSimilarQuestions({
    board: args.board,
    grade: args.grade,
    subjectSlug: subject?.slug ?? null,
    subjectName: subject?.name ?? '',
    sources: [
      {
        index: item.index,
        type: questionTypeFor(item),
        question: item.question,
        options: item.options ?? null,
        answer: item.answer,
        marks: item.marks ?? null,
        ...(await figureMediaFor(item, { pdfKey: args.pdfKey })),
      },
    ],
    deadline: Date.now() + SIMILAR_ROW_BUDGET_MS,
    storePicture: questionPictureStore(args.owner),
  });
  const similar = drafted.get(item.index);
  return similar?.length ? { ...item, similar } : null;
}

export async function publishRowWithSimilar(
  tx: Prisma.TransactionClient,
  args: {
    item: CustomPaperItem;
    type: QuestionType;
    place: QuestionPlace;
    createdBy: string;
    data: (
      fields: ReturnType<typeof questionFieldsFromItem>,
      role: 'paper' | 'similar',
    ) => Prisma.QuestionUncheckedCreateInput;
  },
): Promise<{ id: string; maxMarks: number }> {
  const fields = questionFieldsFromItem(args.item, args.type, args.place);
  const question = await tx.question.create({
    data: args.data(fields, 'paper'),
    select: { id: true },
  });
  const similarIds: string[] = [];
  for (const similar of args.item.similar ?? []) {
    const row = await tx.question.create({
      data: args.data(
        questionFieldsFromItem(similarAsItem(args.item, similar), args.type, args.place),
        'similar',
      ),
      select: { id: true },
    });
    similarIds.push(row.id);
  }
  await linkSimilarQuestions(tx, {
    questionIds: [question.id, ...similarIds],
    createdBy: args.createdBy,
  });
  return { id: question.id, maxMarks: fields.maxMarks };
}

const ROW_VIDEO_SEARCHES = 3;

const ROW_VIDEO_DAILY_LIMIT = 20;

export async function findRowVideos(
  req: Request,
  res: Response,
  args: {
    board: Board;
    grade: Grade;
    subjectName: string;
    concepts: readonly ConceptOption[];
    item: CustomPaperItem;
  },
): Promise<VideoDTO[] | null> {
  if (!isYouTubeConfigured()) {
    fail(res, 503, 'Video search isn’t set up on this server yet.');
    return null;
  }
  const tagged = args.concepts.find((c) => c.subtopicId === args.item.subtopicId);
  const concept = (args.item.concept ?? '').trim();
  if (!tagged && !concept) {
    fail(
      res,
      400,
      'Tag this question with its sub-topic first, so the search knows what to look for.',
    );
    return null;
  }
  const withinQuota = await consumeDailyQuota({
    scope: 'paper-videos',
    userId: req.user!.id,
    dayKey: istDayKey(),
    max: ROW_VIDEO_DAILY_LIMIT,
  });
  if (!withinQuota) {
    fail(
      res,
      429,
      'That’s the most video searches for today. Try again tomorrow, or paste a link.',
    );
    return null;
  }
  const place = placeOf(args.board, args.grade, args.subjectName, '', tagged, concept);
  const { videos } = await findQuestionVideos([questionVideoQueries(place, concept)], {
    maxSearches: ROW_VIDEO_SEARCHES,
  });
  const found = videos[0] ?? [];
  if (found.length === 0) {
    fail(
      res,
      503,
      'No videos found for this question right now. Try again later, or paste a link.',
    );
    return null;
  }
  return found;
}

const ordinal = (n: number): string =>
  n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;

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
