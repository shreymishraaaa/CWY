import crypto from 'node:crypto';
import type { Job } from 'bullmq';
import { createRequire } from 'node:module';
import { Prisma, prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import { MAX_PDF_PAGES, type CustomPaperExtractJobData } from '@cwy/config/contracts';
import { solvePaper } from '@cwy/core/ai';
import { getObjectBytes } from '@cwy/utilities';

/**
 * Teacher custom-paper extraction and solving.
 *
 * The teacher presigns and uploads a PDF straight to S3; this worker fetches it,
 * extracts the text, asks Gemini to extract and solve every question, and persists
 * the result for review.
 *
 * The PDF parse moved here from the API as part of getting file bytes out of
 * Express. That relocation also moves the content-hash dedupe, because the hash is
 * of the extracted TEXT — which does not exist until the parse. The dedupe is
 * therefore a check for an already-solved paper with the same content rather than
 * a pre-upload rejection, and it still prevents a second paid solve.
 */

// pdf-parse is CommonJS and its entry point runs a debug harness when imported as
// a module by some bundlers; requiring the library file directly avoids that.
const require = createRequire(import.meta.url);
const pdfParse = require('pdf-parse') as (
  data: Buffer,
) => Promise<{ text: string; numpages: number }>;

async function failPaper(id: string, error: string): Promise<void> {
  await prisma.customPaper
    .update({ where: { id }, data: { status: 'failed', error } })
    .catch(() => undefined);
}

export async function processCustomPaperExtract(
  job: Job<CustomPaperExtractJobData>,
): Promise<void> {
  const { customPaperId } = job.data;

  const paper = await prisma.customPaper.findUnique({ where: { id: customPaperId } });
  if (!paper) throw new Error(`CustomPaper ${customPaperId} not found`);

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

  try {
    if (!paper.s3Key) {
      await failPaper(paper.id, 'No uploaded file is associated with this paper.');
      return;
    }

    // ── Fetch and parse ──
    const bytes = await getObjectBytes(paper.s3Key);

    // A PDF magic-number check, because the presign only constrained the declared
    // content type and a client can PUT anything to a signed URL.
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
      await failPaper(paper.id, 'That file is not a PDF. Please upload a text-based PDF.');
      return;
    }

    let rawText: string;
    let pageCount: number;
    try {
      const parsed = await pdfParse(bytes);
      rawText = (parsed.text ?? '').trim();
      pageCount = parsed.numpages;
    } catch (err) {
      logger.warn('PDF parse failed', {
        customPaperId,
        err: err instanceof Error ? err.message : String(err),
      });
      await failPaper(paper.id, "Couldn't read that PDF. Please upload a text-based PDF.");
      return;
    }

    if (pageCount > MAX_PDF_PAGES) {
      await failPaper(
        paper.id,
        `That PDF has ${pageCount} pages — the limit is ${MAX_PDF_PAGES}. Please split it and upload the parts separately.`,
      );
      return;
    }
    if (!rawText) {
      await failPaper(
        paper.id,
        'No text found in the PDF (scanned-image PDFs are not yet supported).',
      );
      return;
    }

    // ── Content dedupe ──
    //
    // Re-uploading the same PDF must not run a second paid solve. Rows in
    // 'failed' are excluded so a genuine retry still works.
    const contentHash = crypto.createHash('sha256').update(rawText).digest('hex');
    const alreadySolved = await prisma.customPaper.findFirst({
      where: {
        teacherId: paper.teacherId,
        contentHash,
        board: paper.board,
        grade: paper.grade,
        status: { notIn: ['failed', 'processing'] },
        id: { not: paper.id },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, items: true, status: true },
    });
    if (alreadySolved) {
      logger.info('custom-paper-extract: identical paper already solved, copying result', {
        customPaperId,
        sourceId: alreadySolved.id,
      });
      await prisma.customPaper.update({
        where: { id: paper.id },
        data: {
          status: 'review',
          items: alreadySolved.items as Prisma.InputJsonValue,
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
      pageCount,
    });

    const { items } = await solvePaper({ rawText, board: paper.board, grade: paper.grade });

    if (items.length === 0) {
      await failPaper(paper.id, 'No questions could be extracted from this paper.');
      return;
    }

    await prisma.customPaper.update({
      where: { id: paper.id },
      data: {
        // Awaiting teacher review before publish.
        status: 'review',
        items: items as unknown as Prisma.InputJsonValue,
        contentHash,
        error: null,
        // Free the raw text now that the questions and answers are stored.
        rawText: null,
      },
    });

    logger.info('Custom paper solved', { customPaperId, itemCount: items.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error('Failed to solve custom paper', { customPaperId, err: message });

    // Mark 'failed' only on the FINAL attempt. An earlier failure is about to be
    // retried, and a premature 'failed' flashes in the teacher's UI and re-opens
    // the dedupe window mid-retry.
    const attemptsAllowed = job.opts.attempts ?? 1;
    if (job.attemptsMade + 1 >= attemptsAllowed) {
      await failPaper(customPaperId, message);
    }
    // Rethrow so BullMQ records the failure and retries while attempts remain.
    throw err;
  }
}
