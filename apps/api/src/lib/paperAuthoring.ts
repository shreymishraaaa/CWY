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

// Defined in core, beside `questionFieldsFromItem`, because the extraction
// worker places a row for its video searches the same way.
export { placeOf };

/**
 * Server helpers shared by the paper editor's routes (`routes/teacher.ts`) and
 * the authoring routes (`routes/teacherAuthoring.ts`), so "the concepts of a
 * subject", "draft TEAM for a row" and "how an AI failure reads to a teacher"
 * mean one thing in both.
 */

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
  /** The uploaded paper, read only when the row's figure is not yet a picture. */
  pdfKey?: string | null;
}): Promise<CustomPaperItem> {
  const { item } = args;
  const want = partsToDraft(item, args.parts, args.mode);
  let next = item;
  if (want.length > 0) {
    const type = item.type ?? 'SHORT_DESC';
    const draft = await draftTeamParts({
      // A question about a figure is drafted looking at it, and at its
      // choices when they are pictures.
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
  // Every report groups by sub-topic; a row nobody tagged would fall out of
  // all of them. A guess is not a tag, so only a real match is applied.
  if (!next.subtopicId) {
    const tag = tagConcept(next.question, args.concepts);
    if (tag) next = { ...next, subtopicId: tag.subtopicId, concept: tag.name };
  }
  return next;
}

/**
 * The editor's "Generate marking scheme": a scheme for one written row (or a
 * new one), or — with no `index` — for every written row that has none. Built
 * on each row's own model answer, which is left as it is. Returns the rows it
 * asked for and the schemes the AI wrote; `withDraftedSchemes` puts them on the
 * rows as they stand once the call is back. Throws the provider's errors
 * (`aiFailure` turns them into words).
 */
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

/** The editor's own type: an MCQ whose key is not marked yet is still an MCQ. */
const rowType = (item: CustomPaperItem): QuestionType => item.type ?? questionTypeFor(item);

/**
 * Drafted schemes on the rows as they stand NOW — read again after the AI call,
 * so an edit saved while it ran is kept. Asked for every missing scheme, a row
 * that has gained one meanwhile keeps its own; asked for one row, that row's is
 * replaced. A scheme the AI wrote is flagged on the Answer part (`aiDrafted`)
 * until the teacher edits it.
 */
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

/**
 * A draft's stored rows, in the editor's shape — read this way for the editor,
 * for every per-row action and for publish. Old extractions stored one `hint`.
 * Each row's help is put in its question's notation (`itemInSourceNotation`),
 * so a draft written before that rule shows and publishes without stray `$`s;
 * and an MCQ's question, and each similar question's, loses the choices the
 * reader printed into it as well as into its options (`choicesApart`), so a
 * draft extracted before that rule reaches no student with them twice.
 */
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
        // Read through the stored rule, so a row found when a question carried
        // five comes back as the three it may carry now and still saves.
        ...(item.videos === undefined ? {} : { videos: storedVideos(item.videos) }),
        similar: item.similar?.map((similar) => choicesApart(similar)),
      }),
    ),
  );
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
    // Its similar questions get the same two fixes, and no more than a row
    // has tries for (the editor never shows more).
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
  // Papers carry MCQs only, for now. Typed by the same rule publish uses, so a
  // row the editor showed as written cannot slip through as one.
  const notOffered = items
    .filter((item) => !isEnabledQuestionType(questionTypeFor(item)))
    .map((item) => item.index);
  if (notOffered.length) {
    return {
      ok: false,
      error: `Questions ${notOffered.join(', ')} use unsupported question types. Change their type or remove them.`,
    };
  }
  // Similar questions: the editor's own rule, so "ready" means one thing.
  // A row with none still publishes; one with a broken one does not, because
  // a student would meet that broken question at a try.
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

/** One drafting call's budget when a teacher asks for one row's similar questions. */
const SIMILAR_ROW_BUDGET_MS = 90_000;

/**
 * Draft one row's similar questions again, with the prompt for the paper's
 * subject and class. Returns the row with its new `similar`, or null when AI
 * wrote none that passed — the caller says so rather than wiping what the row
 * had. Throws the provider's errors (`aiFailure` turns them into words).
 */
export async function draftRowSimilar(args: {
  board: Board;
  grade: Grade;
  subjectId: string | null;
  item: CustomPaperItem;
  /** The uploaded paper, read only when the row's figure is not yet a picture. */
  pdfKey?: string | null;
  /**
   * Whose pictures a similar question drawn for this row become: the paper's
   * workspace, and the person asking — the owner its uploaded pictures have.
   */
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
        // Its similar questions are shown with the same figure, or one drawn
        // from it, and with picture choices when its choices are pictures.
        ...(await figureMediaFor(item, { pdfKey: args.pdfKey })),
      },
    ],
    deadline: Date.now() + SIMILAR_ROW_BUDGET_MS,
    storePicture: questionPictureStore(args.owner),
  });
  const similar = drafted.get(item.index);
  return similar?.length ? { ...item, similar } : null;
}

/**
 * Publish one paper row: its question, then each of its similar questions
 * beside it, all in one `QuestionVariantGroup`. Returns the paper question's
 * id — the only one that goes in `Paper.questionIds`.
 *
 * `data` builds the route's own create payload (whose the rows are, their
 * tags) around the fields shaped from a row, so the paper question and its
 * similar ones are written by the same code. A similar question is the row
 * with its own text, choices, answer and TEAM (`similarAsItem`), so it matches
 * the row on everything the group checks, and `linkSimilarQuestions` would
 * refuse the publish if it ever did not.
 */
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

/** Searches one "Find videos" may spend: the question's own, its sub-topic's and its topic's. */
const ROW_VIDEO_SEARCHES = 3;

/**
 * "Find videos" clicks per person per IST day. Each can spend three searches
 * of 100 units against the project's 10,000 — shared with every upload and
 * every student — so one editor cannot spend the day's quota alone.
 */
const ROW_VIDEO_DAILY_LIMIT = 20;

/**
 * One row's YouTube videos, found again — what an upload does for every row
 * while it is read, for a row typed in, picked from the bank or re-tagged
 * since. Answers the videos, or null once it has told the person why there
 * are none: search not configured, nothing to search for, today's limit
 * reached, or nothing found. A row keeps what it had unless this finds some.
 */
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
  // No fallback topic: an untagged row's would be the paper's title.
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

/** "1st", "2nd" — which similar question of a row a message is about. */
const ordinal = (n: number): string =>
  n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;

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
