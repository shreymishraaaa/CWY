import crypto from 'node:crypto';
import type { Job } from 'bullmq';
import { Prisma, prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import {
  MAX_PDF_BYTES,
  QUESTION_VIDEOS,
  lacksMarkingScheme,
  questionVideoQueries,
  type CustomPaperExtractJobData,
  type MarkingStepDTO,
  type PaperFigureRef,
  type QuestionImageItem,
  type SimilarQuestionItem,
  type VideoDTO,
} from '@cwy/config/contracts';
import {
  figureMediaFor,
  placeOf,
  questionPictureStore,
  questionTypeFor,
  subjectConcepts,
} from '@cwy/core';
import {
  AiContentRefused,
  AiNotConfigured,
  AiQuotaExhausted,
  applyConceptTags,
  isOpenRouterConfigured,
  PAPER_BUDGET_MS,
  REFUSAL_PAPER_ITEM,
  SCHEME_BUDGET_MS,
  SIMILAR_BUDGET_MS,
  draftMarkingSchemes,
  draftSimilarQuestions,
  solvePaper,
  tagQuestionsWithAi,
  type AiMedia,
  type PaperSolveItem,
} from '@cwy/core/ai';
import {
  findQuestionVideos,
  getObjectBytes,
  isYouTubeConfigured,
  ObjectTooLargeError,
} from '@cwy/utilities';
import { withFigureCrops } from '../lib/figureCrops';

/**
 * Custom-paper extraction, solving and tagging — a teacher's upload, or a
 * platform operator's past paper (`isGlobal`). One job for both: the two
 * differ only in whose sub-topics a row may be filed under.
 *
 * The uploader presigns and PUTs a PDF straight to S3; this worker fetches it,
 * sends the original bytes through OpenRouter, files each extracted question
 * under one of the subject's real sub-topics in a second, much smaller call,
 * drafts each row's similar questions — what a student meets at tries 2 and 3
 * instead of the same question again — and, beside them, a marking scheme for
 * each written row, finds three YouTube videos for each, and persists the rows
 * for review. Nothing is published from here.
 *
 * The byte hash is calculated before the paid model call, so re-uploading the
 * same PDF can reuse the prior result without any OCR or text-extraction pass.
 */

/** What an uploader is told. Never the provider's message, which is for operators. */
const NOT_CONFIGURED_MESSAGE =
  'AI is not configured, so this PDF could not be read. Type the questions in manually instead.';
const QUOTA_MESSAGE =
  'AI reading has reached its usage limit. Type the questions in manually, or try the upload again later.';
const GENERIC_MESSAGE =
  'The AI could not read this paper. Try the upload again in a few minutes, or type the questions in manually.';

/** How an extraction failure reads to the person who uploaded the paper. */
export function readableExtractFailure(err: unknown): string {
  if (err instanceof AiNotConfigured) return NOT_CONFIGURED_MESSAGE;
  if (err instanceof AiQuotaExhausted) return QUOTA_MESSAGE;
  if (err instanceof AiContentRefused) return err.message;
  return GENERIC_MESSAGE;
}

async function failPaper(id: string, error: string): Promise<void> {
  await prisma.customPaper
    .update({ where: { id }, data: { status: 'failed', error } })
    .catch(() => undefined);
}

/**
 * File every row under a sub-topic: one model call, the word-match when the
 * model cannot be asked. Never fails the extraction — an untagged row is
 * something the reviewer fixes with one click; a paper lost to a tagging
 * hiccup is an upload to redo.
 */
async function tagRows(
  paper: {
    id: string;
    tenantId: string;
    isGlobal: boolean;
    board: string;
    grade: string;
    subjectId: string | null;
  },
  items: PaperSolveItem[],
  deadline: number,
): Promise<PaperSolveItem[]> {
  if (!paper.subjectId || items.length === 0) return items;
  const [concepts, subject] = await Promise.all([
    // A paper for every school files only under CWY's shared tree.
    subjectConcepts(paper.subjectId, paper.isGlobal ? 'GLOBAL' : { tenantId: paper.tenantId }),
    prisma.subject.findUnique({ where: { id: paper.subjectId }, select: { name: true } }),
  ]);
  if (concepts.length === 0) return items;

  let aiTags: Awaited<ReturnType<typeof tagQuestionsWithAi>> | null = null;
  try {
    aiTags = await tagQuestionsWithAi({
      board: paper.board,
      grade: paper.grade,
      subject: subject?.name ?? '',
      concepts,
      items,
      deadline,
    });
  } catch (err) {
    logger.warn('custom-paper-extract: AI tagging unavailable, using the word-match', {
      customPaperId: paper.id,
      err: err instanceof Error ? err.name : String(err),
    });
  }
  const tagged = applyConceptTags(items, concepts, aiTags);
  logger.info('custom-paper-extract: rows tagged', {
    customPaperId: paper.id,
    by: aiTags ? 'ai' : 'rule',
    tagged: tagged.filter((item) => 'subtopicId' in item && item.subtopicId).length,
    of: items.length,
  });
  return tagged;
}

type DraftRow = Omit<PaperSolveItem, 'figures'> & {
  subtopicId?: string | null;
  markingScheme?: MarkingStepDTO[];
  similar?: SimilarQuestionItem[];
  videos?: VideoDTO[];
  images?: QuestionImageItem[];
  figures?: PaperFigureRef[];
};

/**
 * Draft every row's similar questions, with the prompt for the paper's subject
 * and class. Done here, before the paper reaches 'review', because the editor
 * saves rows whole: a draft landing after the teacher started editing would
 * overwrite her work.
 *
 * Has its own budget after the solve's, and never fails the extraction — a
 * row without similar questions still publishes (its tries 2 and 3 ask its own
 * question again), and the editor can draft them for one row at a time.
 */
async function withSimilarQuestions(
  paper: {
    id: string;
    tenantId: string;
    teacherId: string;
    board: string;
    grade: string;
    subjectId: string | null;
  },
  items: DraftRow[],
  /** The uploaded paper, for the rows whose figure is still only a place on a page. */
  pdf: AiMedia,
): Promise<DraftRow[]> {
  if (items.length === 0) return items;
  try {
    const subject = paper.subjectId
      ? await prisma.subject.findUnique({
          where: { id: paper.subjectId },
          select: { slug: true, name: true },
        })
      : null;
    const drafted = await draftSimilarQuestions({
      board: paper.board,
      grade: paper.grade,
      subjectSlug: subject?.slug ?? null,
      subjectName: subject?.name ?? '',
      // A question with a figure is drafted looking at it: its similar
      // questions are shown with the same figure, or one drawn from it — and
      // get picture choices when its choices are pictures.
      sources: await Promise.all(
        items.map(async (item) => ({
          index: item.index,
          type: questionTypeFor(item),
          question: item.question,
          options: item.options ?? null,
          answer: item.answer,
          marks: item.marks ?? null,
          ...(await figureMediaFor(item, { pdf })),
        })),
      ),
      deadline: Date.now() + SIMILAR_BUDGET_MS,
      // A drawn picture has the same owner as the figures cut from this paper.
      storePicture: questionPictureStore({ tenantId: paper.tenantId, userId: paper.teacherId }),
    });
    logger.info('custom-paper-extract: similar questions drafted', {
      customPaperId: paper.id,
      rows: drafted.size,
      of: items.length,
      subject: subject?.slug ?? null,
    });
    return items.map((item) =>
      drafted.has(item.index) ? { ...item, similar: drafted.get(item.index) } : item,
    );
  } catch (err) {
    logger.warn('custom-paper-extract: similar questions unavailable', {
      customPaperId: paper.id,
      err: err instanceof Error ? err.name : String(err),
    });
    return items;
  }
}

/**
 * A marking scheme for every written row that has none, built on the answer
 * the reader wrote — what the grader marks a student's written answer against.
 * Every upload gets them by default, so a teacher reviews a scheme rather
 * than writing one. Drafted beside the similar questions (the two are
 * independent), and here, before 'review', for the same reason: the editor
 * saves rows whole.
 *
 * Never fails the extraction. A row without a scheme still publishes, marked
 * against its answer, and the editor can generate one.
 */
async function markingSchemesFor(
  paper: { id: string; board: string; grade: string; subjectId: string | null },
  items: readonly DraftRow[],
): Promise<Map<number, MarkingStepDTO[]>> {
  const wanting = items
    .map((item) => ({ item, type: questionTypeFor(item) }))
    // A row the guardrail withheld is the teacher's to write, scheme and all.
    .filter(
      ({ item, type }) =>
        item.answer !== REFUSAL_PAPER_ITEM && lacksMarkingScheme({ ...item, type }),
    );
  if (wanting.length === 0) return new Map();
  try {
    const subject = paper.subjectId
      ? await prisma.subject.findUnique({ where: { id: paper.subjectId }, select: { name: true } })
      : null;
    const schemes = await draftMarkingSchemes({
      board: paper.board,
      grade: paper.grade,
      subjectName: subject?.name ?? '',
      sources: wanting.map(({ item, type }) => ({
        index: item.index,
        type,
        marks: item.marks ?? null,
        question: item.question,
        answer: item.answer,
      })),
      deadline: Date.now() + SCHEME_BUDGET_MS,
    });
    logger.info('custom-paper-extract: marking schemes drafted', {
      customPaperId: paper.id,
      rows: schemes.size,
      of: wanting.length,
    });
    return schemes;
  } catch (err) {
    logger.warn('custom-paper-extract: marking schemes unavailable', {
      customPaperId: paper.id,
      err: err instanceof Error ? err.name : String(err),
    });
    return new Map();
  }
}

/** Each row its drafted scheme, where it still has none. */
function withSchemes(items: DraftRow[], schemes: ReadonlyMap<number, MarkingStepDTO[]>) {
  return items.map((item) =>
    schemes.has(item.index) && lacksMarkingScheme({ ...item, type: questionTypeFor(item) })
      ? { ...item, markingScheme: schemes.get(item.index) }
      : item,
  );
}

/**
 * Searches one upload may spend finding videos. Each is 100 of the project's
 * 10,000 daily YouTube units, shared with every other upload and with the
 * students' library, so a forty-question paper cannot spend the day alone. The
 * sub-topics are searched first (`findQuestionVideos`), so even a paper that
 * runs out gives every question its sub-topic's videos.
 */
const PAPER_VIDEO_SEARCHES = 20;
/** No new search starts after this, whatever is left of the budget above. */
const VIDEO_BUDGET_MS = 60_000;

/** Cutting figures out: a few hundred milliseconds a page, so a minute is many pages. */
const CROP_BUDGET_MS = 60_000;

/**
 * Find three YouTube videos for every row that has none — the help the
 * exam plays after a student's second try. Here, before 'review', for the same
 * reason as the similar questions: the editor saves rows whole.
 *
 * `focus` is what the reader called each question before tagging replaced it
 * with the sub-topic's name; it is the most specific search there is.
 *
 * Never fails the extraction. With no YouTube key, a spent quota or nothing
 * found, a row publishes without videos and the exam searches its sub-topic
 * live, as it did before; the editor shows which rows are short.
 */
async function withVideos(
  paper: {
    id: string;
    tenantId: string;
    isGlobal: boolean;
    board: string;
    grade: string;
    subjectId: string | null;
  },
  items: DraftRow[],
  focus: ReadonlyMap<number, string> = new Map(),
): Promise<DraftRow[]> {
  const wanting = items.filter((item) => !item.videos?.length);
  if (wanting.length === 0) return items;
  if (!isYouTubeConfigured()) {
    logger.info('custom-paper-extract: YOUTUBE_API_KEY is not set; rows have no videos', {
      customPaperId: paper.id,
    });
    return items;
  }
  try {
    const [concepts, subject] = paper.subjectId
      ? await Promise.all([
          subjectConcepts(
            paper.subjectId,
            paper.isGlobal ? 'GLOBAL' : { tenantId: paper.tenantId },
          ),
          prisma.subject.findUnique({ where: { id: paper.subjectId }, select: { name: true } }),
        ])
      : [[], null];
    const searchable = wanting.flatMap((item) => {
      const tagged = concepts.find((c) => c.subtopicId === item.subtopicId);
      const concept = (item.concept ?? '').trim();
      if (!tagged && !concept) return [];
      // No fallback topic for an untagged row: there is none to name.
      const place = placeOf(paper.board, paper.grade, subject?.name ?? '', '', tagged, concept);
      return [{ index: item.index, queries: questionVideoQueries(place, focus.get(item.index)) }];
    });
    const { videos, searches } = await findQuestionVideos(
      searchable.map((s) => s.queries),
      { maxSearches: PAPER_VIDEO_SEARCHES, deadline: Date.now() + VIDEO_BUDGET_MS },
    );
    const found = new Map(searchable.map((s, i) => [s.index, videos[i] ?? []]));
    logger.info('custom-paper-extract: videos found', {
      customPaperId: paper.id,
      rows: [...found.values()].filter((list) => list.length >= QUESTION_VIDEOS.min).length,
      of: items.length,
      searches,
    });
    return items.map((item) =>
      found.get(item.index)?.length ? { ...item, videos: found.get(item.index) } : item,
    );
  } catch (err) {
    logger.warn('custom-paper-extract: videos unavailable', {
      customPaperId: paper.id,
      err: err instanceof Error ? err.name : String(err),
    });
    return items;
  }
}

export async function processCustomPaperExtract(
  job: Job<CustomPaperExtractJobData>,
): Promise<void> {
  const { tenantId, customPaperId } = job.data;

  const paper = await prisma.customPaper.findUnique({ where: { id: customPaperId } });
  // Removed by its teacher before it was read (My papers' Remove): nothing to
  // read, and a retry would find nothing either.
  if (!paper) {
    logger.info('custom-paper-extract: paper removed before it was read', { customPaperId });
    return;
  }

  // Verified before the paid solve, not after.
  if (paper.tenantId !== tenantId) {
    logger.error('custom-paper-extract: tenant mismatch; refusing to process', {
      jobId: job.id,
      customPaperId,
      payloadTenantId: tenantId,
      recordTenantId: paper.tenantId,
    });
    throw new Error('Tenant mismatch between extract job payload and CustomPaper');
  }

  // Already processed? A re-delivered job or a duplicate enqueue. `rawText` is
  // nulled on success, so re-running would otherwise mis-mark a solved paper as
  // "failed: no readable text".
  if (paper.status !== 'processing') {
    logger.info('custom-paper-extract: already processed, skipping', {
      customPaperId,
      status: paper.status,
    });
    return;
  }

  // No key is not a transient fault: say so now, in words the uploader can act
  // on, rather than fetching the file and burning BullMQ's retries on a call
  // that cannot succeed. The draft stays, and can be filled in by hand.
  if (!isOpenRouterConfigured()) {
    logger.warn('custom-paper-extract: OPENROUTER_API_KEY is not configured', { customPaperId });
    await failPaper(paper.id, NOT_CONFIGURED_MESSAGE);
    return;
  }

  // Set while the paid solve runs. It retries inside the paper's budget, so a
  // failure there is final: a BullMQ retry would start a second budget, with
  // the serial queue holding every other upload behind it.
  let solving = false;
  try {
    const deadline = Date.now() + PAPER_BUDGET_MS;
    if (!paper.s3Key) {
      await failPaper(paper.id, 'No uploaded file is associated with this paper.');
      return;
    }

    // ── Fetch and validate ──
    let bytes: Buffer;
    try {
      bytes = await getObjectBytes(paper.s3Key, MAX_PDF_BYTES);
    } catch (err) {
      if (!(err instanceof ObjectTooLargeError)) throw err;
      await failPaper(
        paper.id,
        `That PDF is larger than ${Math.floor(MAX_PDF_BYTES / 1024 / 1024)} MB. Please upload a smaller file.`,
      );
      return;
    }

    // A PDF magic-number check, because the presign only constrained the declared
    // content type and a client can PUT anything to a signed URL.
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
      await failPaper(paper.id, 'That file is not a PDF. Please upload a valid PDF.');
      return;
    }

    // ── Content dedupe ──
    //
    // Re-uploading the same PDF must not run a second paid solve. Rows in
    // 'failed' are excluded so a genuine retry still works. Scoped to the same
    // subject and the same kind of paper, because the copied rows carry tags
    // that only mean something in that subject's tree.
    const contentHash = crypto.createHash('sha256').update(bytes).digest('hex');
    const pdf: AiMedia = { data: bytes, mimeType: 'application/pdf' };
    const alreadySolved = await prisma.customPaper.findFirst({
      where: {
        teacherId: paper.teacherId,
        contentHash,
        board: paper.board,
        grade: paper.grade,
        subjectId: paper.subjectId,
        isGlobal: paper.isGlobal,
        status: { notIn: ['failed', 'processing'] },
        id: { not: paper.id },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, items: true, status: true },
    });
    // A solve from before rows carried an explanation would copy every row in
    // blank; that paper is solved again, once, and the new solve is reused.
    const reusable =
      alreadySolved &&
      Array.isArray(alreadySolved.items) &&
      alreadySolved.items.every(
        (row) =>
          typeof row === 'object' &&
          row !== null &&
          String((row as { explanation?: unknown }).explanation ?? '').trim().length > 0,
      );
    if (alreadySolved && reusable) {
      logger.info('custom-paper-extract: identical paper already solved, copying result', {
        customPaperId,
        sourceId: alreadySolved.id,
      });
      // A solve from before rows carried similar questions is copied, then
      // given them: drafting is far cheaper than reading the PDF again.
      // Rows from before figures were cut have them cut now, from this copy.
      const copied = await withFigureCrops(
        alreadySolved.items as unknown as DraftRow[],
        bytes,
        { tenantId: paper.tenantId, userId: paper.teacherId },
        Date.now() + CROP_BUDGET_MS,
      );
      // Likewise marking schemes, for a solve from before rows were given them.
      const [drafted, schemes] = await Promise.all([
        copied.some((row) => row.similar?.length)
          ? copied
          : withSimilarQuestions(paper, copied, pdf),
        markingSchemesFor(paper, copied),
      ]);
      // Likewise videos, for a row the earlier upload found none for.
      const rows = await withVideos(paper, withSchemes(drafted, schemes));
      await prisma.customPaper.update({
        where: { id: paper.id },
        data: {
          status: 'review',
          items: rows as unknown as Prisma.InputJsonValue,
          contentHash,
          error: null,
          rawText: null,
        },
      });
      return;
    }

    logger.info('Solving custom paper', {
      customPaperId,
      board: paper.board,
      grade: paper.grade,
      isGlobal: paper.isGlobal,
    });

    solving = true;
    const { items: solved } = await solvePaper({
      pdf,
      board: paper.board,
      grade: paper.grade,
      deadline,
    });
    solving = false;

    if (solved.length === 0) {
      await failPaper(paper.id, 'No questions could be extracted from this paper.');
      return;
    }

    // The reader's own label for each question, before tagging replaces it
    // with its sub-topic's name: the most specific video search there is.
    const focus = new Map(solved.map((item) => [item.index, (item.concept ?? '').trim()]));
    // Each figure the reader saw, cut out of the page and made the question's
    // picture — before similar questions are drafted, which then see the cut.
    const cut = await withFigureCrops(
      solved,
      bytes,
      { tenantId: paper.tenantId, userId: paper.teacherId },
      Date.now() + CROP_BUDGET_MS,
    );
    const tagged = await tagRows(paper, cut, deadline);
    const [drafted, schemes] = await Promise.all([
      withSimilarQuestions(paper, tagged, pdf),
      markingSchemesFor(paper, tagged),
    ]);
    const items = await withVideos(paper, withSchemes(drafted, schemes), focus);

    await prisma.customPaper.update({
      where: { id: paper.id },
      data: {
        // Awaiting review before publish.
        status: 'review',
        items: items as unknown as Prisma.InputJsonValue,
        contentHash,
        error: null,
        // Legacy column remains empty; the original PDF is the model input.
        rawText: null,
      },
    });

    logger.info('Custom paper solved', { customPaperId, itemCount: items.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error('Failed to solve custom paper', { customPaperId, err: message });

    // A spent quota or a refused paper will fail identically on a retry, and a
    // failed solve has already had its retries.
    const permanent =
      solving ||
      err instanceof AiNotConfigured ||
      err instanceof AiQuotaExhausted ||
      err instanceof AiContentRefused;
    // Otherwise mark 'failed' only on the FINAL attempt. An earlier failure is
    // about to be retried, and a premature 'failed' flashes in the uploader's UI
    // and re-opens the dedupe window mid-retry.
    const attemptsAllowed = job.opts.attempts ?? 1;
    if (permanent || job.attemptsMade + 1 >= attemptsAllowed) {
      await failPaper(customPaperId, readableExtractFailure(err));
    }
    if (permanent) return;
    // Rethrow so BullMQ records the failure and retries while attempts remain.
    throw err;
  }
}
