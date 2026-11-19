/**
 * A question's figure, as an AI call is shown it.
 *
 * A question about a diagram cannot be solved, or given a similar question,
 * by a model that cannot see the diagram. Every drafting surface that reads a
 * paper row — similar questions in the extraction worker, and TEAM and similar
 * questions on demand in the editor — asks here for what to attach:
 *
 *   - the row's own pictures, when it has any (a cropped figure, or an image
 *     its teacher added);
 *   - otherwise, when the paper's reader saw a figure that is not yet a
 *     picture on the row, the uploaded PDF itself and the pages it is on.
 *
 * Never throws: a picture that cannot be fetched is a call made without it,
 * which is what happened before figures were known at all.
 */

import { logger } from '@cwy/config';
import {
  MAX_PDF_BYTES,
  MAX_QUESTION_IMAGE_BYTES,
  paperFigureRefs,
  storedQuestionImages,
  type CustomPaperItem,
} from '@cwy/config/contracts';
import { getObjectBytes } from '@cwy/utilities';
import { mimeForKey } from './ai/media';
import type { AiMedia } from './ai/providers/openrouter';

export interface FigureMedia {
  figures?: AiMedia[];
  /** Set when `figures` is the whole paper: where in it the figure is printed. */
  figurePages?: number[];
}

/**
 * What to attach for one row's figure.
 *
 * @param paper The uploaded PDF, already in memory (`pdf`, the worker), or its
 *              key to fetch only if a row needs it (`pdfKey`, the editor).
 */
export async function figureMediaFor(
  item: Pick<CustomPaperItem, 'images' | 'figures'>,
  paper: { pdf?: AiMedia | null; pdfKey?: string | null } = {},
): Promise<FigureMedia> {
  const images = storedQuestionImages(item.images);
  if (images.length > 0) {
    const fetched = await Promise.all(
      images.map(async (image): Promise<AiMedia | null> => {
        const mimeType = mimeForKey(image.key);
        if (!mimeType) return null;
        try {
          return { data: await getObjectBytes(image.key, MAX_QUESTION_IMAGE_BYTES), mimeType };
        } catch (err) {
          logger.warn('question figure could not be read for the AI', {
            err: err instanceof Error ? err.name : String(err),
          });
          return null;
        }
      }),
    );
    const figures = fetched.filter((media): media is AiMedia => media !== null);
    return figures.length ? { figures } : {};
  }

  const refs = paperFigureRefs(item.figures);
  if (refs.length === 0) return {};
  let pdf = paper.pdf ?? null;
  if (!pdf && paper.pdfKey) {
    try {
      pdf = {
        data: await getObjectBytes(paper.pdfKey, MAX_PDF_BYTES),
        mimeType: 'application/pdf',
      };
    } catch (err) {
      logger.warn('uploaded paper could not be read for a figure', {
        err: err instanceof Error ? err.name : String(err),
      });
    }
  }
  if (!pdf) return {};
  return {
    figures: [pdf],
    figurePages: [...new Set(refs.map((ref) => ref.page))].sort((a, b) => a - b),
  };
}
