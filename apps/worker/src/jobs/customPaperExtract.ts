import crypto from 'node:crypto';
import type { Job } from 'bullmq';
import { Prisma, prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import type { CustomPaperExtractJobData } from '@cwy/config/contracts';
import { solvePaper } from '@cwy/core/ai';
import { getObjectBytes } from '@cwy/utilities';

/**
 * Teacher custom-paper extraction and solving.
 *
 * The teacher presigns and uploads a PDF straight to S3; this worker fetches it,
 * sends the original PDF bytes directly to Gemini 3.6 Flash, and persists the
 * extracted questions and solutions for review.
 *
 * The byte hash is calculated before the paid model call, so re-uploading the
 * same PDF can reuse the prior result without any OCR or text-extraction pass.
 */

async function failPaper(id: string, error: string): Promise<void> {
  await prisma.customPaper
    .update({ where: { id }, data: { status: 'failed', error } })
    .catch(() => undefined);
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

  try {
    if (!paper.s3Key) {
      await failPaper(paper.id, 'No uploaded file is associated with this paper.');
      return;
    }

    // ── Fetch and validate ──
    const bytes = await getObjectBytes(paper.s3Key);

    // A PDF magic-number check, because the presign only constrained the declared
    // content type and a client can PUT anything to a signed URL.
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
      await failPaper(paper.id, 'That file is not a PDF. Please upload a valid PDF.');
      return;
    }

    // ── Content dedupe ──
    //
    // Re-uploading the same PDF must not run a second paid solve. Rows in
    // 'failed' are excluded so a genuine retry still works.
    const contentHash = crypto.createHash('sha256').update(bytes).digest('hex');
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
    });

    const { items } = await solvePaper({
      pdf: { data: bytes, mimeType: 'application/pdf' },
      board: paper.board,
      grade: paper.grade,
    });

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
        // Legacy column remains empty; the original PDF is the model input.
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
