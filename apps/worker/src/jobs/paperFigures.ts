import type { Job } from 'bullmq';
import { logger } from '@cwy/config';
import {
  MAX_PDF_BYTES,
  draftQuestionImages,
  paperFigureRefs,
  type CustomPaperExtractJobData,
  type PaperFigureRef,
  type PaperFiguresResult,
  type QuestionImageItem,
} from '@cwy/config/contracts';
import {
  AiContentRefused,
  AiNotConfigured,
  AiQuotaExhausted,
  findPaperFigures,
} from '@cwy/core/ai';
import { prisma, type Prisma } from '@cwy/db';
import { getObjectBytes } from '@cwy/utilities';
import { withFigureCrops } from '../lib/figureCrops';
import { readableExtractFailure } from './customPaperExtract';

/**
 * Find the figures of a paper already read, cut them out, and put each in its
 * question or its option — the step a paper read before figures existed never
 * had, and a retry for one whose figures could not be cut at the time.
 *
 *   - Rows with no picture and no figure noted are shown to the finder with the
 *     PDF (`findPaperFigures`), which says where each one's figures are.
 *   - Every figure now known and not yet cut is cut out (`withFigureCrops`).
 *   - Only pictures are written back, onto the rows as they stand at the end —
 *     a row whose question changed meanwhile is left alone — so nothing the
 *     teacher wrote is lost to a search that ran beside it.
 *
 * Re-delivery is safe: what was cut is no longer a figure to cut, and a row
 * with a picture is not searched again.
 */

/** One read of the PDF to find figures, then the cuts. */
const FIND_BUDGET_MS = 240_000;
const CUT_BUDGET_MS = 60_000;

type Row = {
  index: number;
  question?: string;
  options?: string[] | null;
  images?: QuestionImageItem[];
  figures?: PaperFigureRef[];
};

export async function processPaperFigures(
  job: Job<CustomPaperExtractJobData>,
): Promise<PaperFiguresResult> {
  const { tenantId, customPaperId } = job.data;
  const none: PaperFiguresResult = { found: 0, cut: 0, left: 0, rows: [] };
  const paper = await prisma.customPaper.findUnique({
    where: { id: customPaperId },
    select: {
      id: true,
      tenantId: true,
      teacherId: true,
      board: true,
      grade: true,
      s3Key: true,
      items: true,
    },
  });
  if (!paper || paper.tenantId !== tenantId) {
    logger.error('paper-figures: paper not found in its tenant', { customPaperId, tenantId });
    return { ...none, error: 'This paper could not be found.' };
  }
  if (!paper.s3Key)
    return { ...none, error: 'This paper was typed in: there is no PDF to search.' };

  const before = Array.isArray(paper.items) ? (paper.items as unknown as Row[]) : [];
  const unknown = before.filter(
    (row) => !draftQuestionImages(row.images).length && !paperFigureRefs(row.figures).length,
  );

  let bytes: Buffer;
  try {
    bytes = await getObjectBytes(paper.s3Key, MAX_PDF_BYTES);
  } catch (err) {
    logger.error('paper-figures: the uploaded PDF could not be read', {
      customPaperId,
      err: err instanceof Error ? err.message : String(err),
    });
    return { ...none, error: 'The uploaded PDF could not be opened. Upload it again.' };
  }

  let located = new Map<number, PaperFigureRef[]>();
  let note: string | undefined;
  if (unknown.length) {
    try {
      located = await findPaperFigures({
        pdf: { data: bytes, mimeType: 'application/pdf' },
        board: paper.board,
        grade: paper.grade,
        rows: unknown.map((row) => ({
          index: row.index,
          question: row.question ?? '',
          options: row.options,
        })),
        deadline: Date.now() + FIND_BUDGET_MS,
      });
    } catch (err) {
      const known =
        err instanceof AiNotConfigured ||
        err instanceof AiQuotaExhausted ||
        err instanceof AiContentRefused;
      logger[known ? 'warn' : 'error']('paper-figures: the finder failed', {
        customPaperId,
        err: err instanceof Error ? err.message : String(err),
      });
      // Figures already noted can still be cut; only the search is lost, and
      // the teacher is told so rather than reading "no pictures found".
      if (!before.some((row) => paperFigureRefs(row.figures).length)) {
        return { ...none, error: readableExtractFailure(err) };
      }
      note = readableExtractFailure(err);
    }
  }

  const searched = before.map((row) =>
    located.has(row.index) ? { ...row, figures: located.get(row.index) } : row,
  );
  const cut = await withFigureCrops(
    searched,
    bytes,
    { tenantId: paper.tenantId, userId: paper.teacherId },
    Date.now() + CUT_BUDGET_MS,
  );

  // What each row gained: pictures that were not on it when the search began.
  const startKeys = new Map(
    before.map((row) => [row.index, new Set(draftQuestionImages(row.images).map((i) => i.key))]),
  );
  const gains = new Map<
    number,
    { question: string; images: QuestionImageItem[]; figures: PaperFigureRef[] }
  >();
  for (const row of cut) {
    const had = startKeys.get(row.index) ?? new Set<string>();
    const images = (row.images ?? []).filter((image) => !had.has(image.key));
    const figures = paperFigureRefs(row.figures);
    const original = before.find((b) => b.index === row.index);
    const changedFigures =
      JSON.stringify(figures) !== JSON.stringify(paperFigureRefs(original?.figures));
    if (images.length || changedFigures) {
      gains.set(row.index, { question: original?.question ?? '', images, figures });
    }
  }

  const gained: number[] = [];
  let added = 0;
  if (gains.size) {
    await prisma.$transaction(async (tx) => {
      // The rows as they are now: the teacher may have saved since this began.
      const [current] = await tx.$queryRaw<{ items: unknown }[]>`
        SELECT items FROM "CustomPaper" WHERE id = ${paper.id} FOR UPDATE`;
      const latest = Array.isArray(current?.items) ? (current.items as Row[]) : [];
      const merged = latest.map((row) => {
        const gain = gains.get(row.index);
        // A row renumbered or rewritten meanwhile is not the row that was searched.
        if (!gain || (row.question ?? '') !== gain.question) return row;
        if (gain.images.length) {
          gained.push(row.index);
          added += gain.images.length;
        }
        return {
          ...row,
          images: draftQuestionImages([...(row.images ?? []), ...gain.images]),
          figures: gain.figures,
        };
      });
      await tx.customPaper.update({
        where: { id: paper.id },
        data: { items: merged as unknown as Prisma.InputJsonValue },
      });
    });
  }

  const result: PaperFiguresResult = {
    found: [...located.values()].reduce((n, figures) => n + figures.length, 0),
    cut: added,
    left: cut.reduce((n, row) => n + paperFigureRefs(row.figures).length, 0),
    rows: gained.sort((a, b) => a - b),
    ...(note ? { note } : {}),
  };
  logger.info('paper-figures: done', { customPaperId, searched: unknown.length, ...result });
  return result;
}
