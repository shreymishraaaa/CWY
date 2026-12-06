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

const NOT_CONFIGURED_MESSAGE =
  'AI is not configured, so this PDF could not be read. Type the questions in manually instead.';
const QUOTA_MESSAGE =
  'AI reading has reached its usage limit. Type the questions in manually, or try the upload again later.';
const GENERIC_MESSAGE =
  'The AI could not read this paper. Try the upload again in a few minutes, or type the questions in manually.';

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

async function markingSchemesFor(
  paper: { id: string; board: string; grade: string; subjectId: string | null },
  items: readonly DraftRow[],
): Promise<Map<number, MarkingStepDTO[]>> {
  const wanting = items
    .map((item) => ({ item, type: questionTypeFor(item) }))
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

function withSchemes(items: DraftRow[], schemes: ReadonlyMap<number, MarkingStepDTO[]>) {
  return items.map((item) =>
    schemes.has(item.index) && lacksMarkingScheme({ ...item, type: questionTypeFor(item) })
      ? { ...item, markingScheme: schemes.get(item.index) }
      : item,
  );
}

const PAPER_VIDEO_SEARCHES = 20;
const VIDEO_BUDGET_MS = 60_000;

const CROP_BUDGET_MS = 60_000;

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
  if (!paper) {
    logger.info('custom-paper-extract: paper removed before it was read', { customPaperId });
    return;
  }

  if (paper.tenantId !== tenantId) {
    logger.error('custom-paper-extract: tenant mismatch; refusing to process', {
      jobId: job.id,
      customPaperId,
      payloadTenantId: tenantId,
      recordTenantId: paper.tenantId,
    });
    throw new Error('Tenant mismatch between extract job payload and CustomPaper');
  }

  if (paper.status !== 'processing') {
    logger.info('custom-paper-extract: already processed, skipping', {
      customPaperId,
      status: paper.status,
    });
    return;
  }

  if (!isOpenRouterConfigured()) {
    logger.warn('custom-paper-extract: OPENROUTER_API_KEY is not configured', { customPaperId });
    await failPaper(paper.id, NOT_CONFIGURED_MESSAGE);
    return;
  }

  let solving = false;
  try {
    const deadline = Date.now() + PAPER_BUDGET_MS;
    if (!paper.s3Key) {
      await failPaper(paper.id, 'No uploaded file is associated with this paper.');
      return;
    }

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

    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
      await failPaper(paper.id, 'That file is not a PDF. Please upload a valid PDF.');
      return;
    }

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
      const copied = await withFigureCrops(
        alreadySolved.items as unknown as DraftRow[],
        bytes,
        { tenantId: paper.tenantId, userId: paper.teacherId },
        Date.now() + CROP_BUDGET_MS,
      );
      const [drafted, schemes] = await Promise.all([
        copied.some((row) => row.similar?.length)
          ? copied
          : withSimilarQuestions(paper, copied, pdf),
        markingSchemesFor(paper, copied),
      ]);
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

    const focus = new Map(solved.map((item) => [item.index, (item.concept ?? '').trim()]));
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
        status: 'review',
        items: items as unknown as Prisma.InputJsonValue,
        contentHash,
        error: null,
        rawText: null,
      },
    });

    logger.info('Custom paper solved', { customPaperId, itemCount: items.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error('Failed to solve custom paper', { customPaperId, err: message });

    const permanent =
      solving ||
      err instanceof AiNotConfigured ||
      err instanceof AiQuotaExhausted ||
      err instanceof AiContentRefused;
    const attemptsAllowed = job.opts.attempts ?? 1;
    if (permanent || job.attemptsMade + 1 >= attemptsAllowed) {
      await failPaper(customPaperId, readableExtractFailure(err));
    }
    if (permanent) return;
    throw err;
  }
}
