import crypto from 'node:crypto';
import type { Job } from 'bullmq';
import { Prisma, prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import {
  MAX_PDF_BYTES,
  type CustomPaperExtractJobData,
  type SimilarQuestionItem,
} from '@cwy/config/contracts';
import { questionTypeFor, subjectConcepts } from '@cwy/core';
import {
  AiContentRefused,
  AiNotConfigured,
  AiQuotaExhausted,
  applyConceptTags,
  isOpenRouterConfigured,
  PAPER_BUDGET_MS,
  SIMILAR_BUDGET_MS,
  draftSimilarQuestions,
  solvePaper,
  tagQuestionsWithAi,
  type PaperSolveItem,
} from '@cwy/core/ai';
import { getObjectBytes, ObjectTooLargeError } from '@cwy/utilities';

/**
 * Custom-paper extraction, solving and tagging — a teacher's upload, or a
 * platform operator's past paper (`isGlobal`). One job for both: the two
 * differ only in whose sub-topics a row may be filed under.
 *
 * The uploader presigns and PUTs a PDF straight to S3; this worker fetches it,
 * sends the original bytes through OpenRouter, files each extracted question
 * under one of the subject's real sub-topics in a second, much smaller call,
 * drafts each row's similar questions — what a student meets at tries 2 and 3
 * instead of the same question again — and persists the rows for review.
 * Nothing is published from here.
 *
 * The byte hash is calculated before the paid model call, so re-uploading the
 * same PDF can reuse the prior result without any OCR or text-extraction pass.
 */

/** What an uploader is told. Never the provider's message, which is for operators. */
const NOT_CONFIGURED_MESSAGE =
  'AI is not configured, so this PDF could not be read. Type the questions in manually instead.';
const QUOTA_MESSAGE =
  'AI reading has hit its daily limit. Try the upload again tomorrow, or type the questions in manually.';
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

type DraftRow = PaperSolveItem & { similar?: SimilarQuestionItem[] };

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
  paper: { id: string; board: string; grade: string; subjectId: string | null },
  items: DraftRow[],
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
      sources: items.map((item) => ({
        index: item.index,
        type: questionTypeFor(item),
        question: item.question,
        options: item.options ?? null,
        answer: item.answer,
        marks: item.marks ?? null,
      })),
      deadline: Date.now() + SIMILAR_BUDGET_MS,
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

export async function processCustomPaperExtract(
  job: Job<CustomPaperExtractJobData>,
): Promise<void> {
  const { tenantId, customPaperId } = job.data;

  const paper = await prisma.customPaper.findUnique({ where: { id: customPaperId } });
  if (!paper) throw new Error(`CustomPaper ${customPaperId} not found`);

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
      const copied = alreadySolved.items as unknown as DraftRow[];
      const rows = copied.some((row) => row.similar?.length)
        ? copied
        : await withSimilarQuestions(paper, copied);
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
      pdf: { data: bytes, mimeType: 'application/pdf' },
      board: paper.board,
      grade: paper.grade,
      deadline,
    });
    solving = false;

    if (solved.length === 0) {
      await failPaper(paper.id, 'No questions could be extracted from this paper.');
      return;
    }

    const tagged = await tagRows(paper, solved, deadline);
    const items = await withSimilarQuestions(paper, tagged);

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
