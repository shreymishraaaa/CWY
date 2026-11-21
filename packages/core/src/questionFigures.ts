/**
 * A question's figure, as an AI call is shown it.
 *
 * A question about a diagram cannot be solved, or given a similar question,
 * by a model that cannot see the diagram. Every drafting surface that reads a
 * paper row — similar questions in the extraction worker, and TEAM and similar
 * questions on demand in the editor — asks here for what to attach:
 *
 *   - the row's own pictures, when it has any (a cropped figure, or an image
 *     its teacher added) — with its choices' pictures apart, when every
 *     choice has one, because its similar questions get picture choices too;
 *   - otherwise, when the paper's reader saw a figure that is not yet a
 *     picture on the row, the uploaded PDF itself and the pages it is on.
 *
 * Never throws: a picture that cannot be fetched is a call made without it,
 * which is what happened before figures were known at all.
 *
 * And the other way: where a picture an AI call drew for a similar question
 * is kept (`questionPictureStore`), beside the figures it was drawn from.
 */

import { logger } from '@cwy/config';
import {
  MAX_PDF_BYTES,
  MAX_QUESTION_IMAGE_BYTES,
  paperFigureRefs,
  storedQuestionImages,
  type CustomPaperItem,
  type QuestionImageItem,
} from '@cwy/config/contracts';
import { getObjectBytes, putObject, questionImageKey } from '@cwy/utilities';
import { mimeForKey } from './ai/media';
import type { AiMedia } from './ai/providers/openrouter';
import type { ChoicePicture } from './ai/similarQuestions';

export interface FigureMedia {
  figures?: AiMedia[];
  /** Set when `figures` is the whole paper: where in it the figure is printed. */
  figurePages?: number[];
  /**
   * When every choice is a picture: each one, in choice order, the row's and
   * as fetched. Never also in `figures`. A surface that does not tell the two
   * apart attaches both (`allFigures`).
   */
  choicePictures?: ChoicePicture[];
}

/** A row's figure and its picture choices as one list, for a call that reads them alike. */
export function allFigures(media: FigureMedia): Pick<FigureMedia, 'figures' | 'figurePages'> {
  const figures = [...(media.figures ?? []), ...(media.choicePictures ?? []).map((c) => c.media)];
  return figures.length ? { figures, figurePages: media.figurePages } : {};
}

/**
 * What to attach for one row's figure.
 *
 * @param paper The uploaded PDF, already in memory (`pdf`, the worker), or its
 *              key to fetch only if a row needs it (`pdfKey`, the editor).
 */
export async function figureMediaFor(
  item: Pick<CustomPaperItem, 'images' | 'figures' | 'options'>,
  paper: { pdf?: AiMedia | null; pdfKey?: string | null } = {},
): Promise<FigureMedia> {
  const images = storedQuestionImages(item.images);
  if (images.length > 0) {
    const fetched = await Promise.all(
      images.map(async (image): Promise<ChoicePicture | null> => {
        const mimeType = mimeForKey(image.key);
        if (!mimeType) return null;
        try {
          const data = await getObjectBytes(image.key, MAX_QUESTION_IMAGE_BYTES);
          return { image, media: { data, mimeType } };
        } catch (err) {
          logger.warn('question figure could not be read for the AI', {
            err: err instanceof Error ? err.name : String(err),
          });
          return null;
        }
      }),
    );
    const read = fetched.filter((picture): picture is ChoicePicture => picture !== null);
    // Choices that are pictures, only when every one could be read: a set
    // missing one is shown to the model as figures, as it was before.
    const choices = (item.options ?? []).map((_, i) => read.find((p) => p.image.option === i));
    const pictureChoices =
      choices.length >= 2 && choices.every(Boolean) ? (choices as ChoicePicture[]) : [];
    const figures = read.filter((p) => !pictureChoices.includes(p)).map((p) => p.media);
    return {
      ...(figures.length ? { figures } : {}),
      ...(pictureChoices.length ? { choicePictures: pictureChoices } : {}),
    };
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

/**
 * A picture's width and height from its header, for a PNG or a JPEG; null for
 * anything else. A stored picture carries its size so a page can hold its
 * place before it loads — a missing one only costs that, so this reads no
 * further than the two formats the image model returns.
 */
export function imageDimensions(
  data: Buffer | Uint8Array,
): { width: number; height: number } | null {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  // PNG: the signature, then IHDR, whose first fields are width and height.
  if (bytes.length >= 24 && bytes.toString('latin1', 1, 4) === 'PNG') {
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  // JPEG: walk the segments to the first start-of-frame, which holds the size.
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 < bytes.length && bytes[at] === 0xff) {
      const marker = bytes[at + 1]!;
      const length = bytes.readUInt16BE(at + 2);
      const isFrame =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isFrame) {
        const height = bytes.readUInt16BE(at + 5);
        const width = bytes.readUInt16BE(at + 7);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (length < 2) return null;
      at += 2 + length;
    }
  }
  return null;
}

/**
 * Where a picture drawn for a question is kept: one of the workspace's
 * question pictures, under the key the server chooses (`questionImageKey`),
 * so the editor signs it and a save accepts it like any figure cut from the
 * paper. `owner` is whose paper it is — the same owner its cut figures have.
 *
 * No `alt`: a picture's alt text goes to the student with it, and the only
 * words that describe a drawn asana name the answer.
 */
export function questionPictureStore(owner: {
  tenantId: string;
  userId: string;
}): (picture: AiMedia) => Promise<QuestionImageItem> {
  return async (picture) => {
    const key = questionImageKey({ ...owner, contentType: picture.mimeType });
    await putObject(key, Buffer.from(picture.data), picture.mimeType);
    const size = imageDimensions(picture.data);
    return { key, width: size?.width ?? null, height: size?.height ?? null, alt: null };
  };
}
