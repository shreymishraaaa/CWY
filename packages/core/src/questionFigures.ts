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
  figurePages?: number[];
  choicePictures?: ChoicePicture[];
}

export function allFigures(media: FigureMedia): Pick<FigureMedia, 'figures' | 'figurePages'> {
  const figures = [...(media.figures ?? []), ...(media.choicePictures ?? []).map((c) => c.media)];
  return figures.length ? { figures, figurePages: media.figurePages } : {};
}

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

export function imageDimensions(
  data: Buffer | Uint8Array,
): { width: number; height: number } | null {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (bytes.length >= 24 && bytes.toString('latin1', 1, 4) === 'PNG') {
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    return width > 0 && height > 0 ? { width, height } : null;
  }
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
