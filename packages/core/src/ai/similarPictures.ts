import { logger, type Board, type Grade } from '@cwy/config';
import { MAX_QUESTION_IMAGE_BYTES, QUESTION_IMAGE_CONTENT_TYPES } from '@cwy/config/contracts';
import { generateImage, type AiMedia } from './providers/openrouter';
import { similarPictureHumanPrompt, similarPictureSystemPrompt } from './prompts';

export const PICTURE_BRIEF_CHARS = 600;
const PICTURE_TIMEOUT_MS = 60_000;
const MAX_REFERENCES = 2;
const SUBJECT_CHARS = 120;

const clamp = (s: string, n: number): string => s.replace(/\s+/g, ' ').trim().slice(0, n);

export function isStorablePicture(picture: AiMedia): boolean {
  return (
    (QUESTION_IMAGE_CONTENT_TYPES as readonly string[]).includes(picture.mimeType) &&
    picture.data.length > 0 &&
    picture.data.length <= MAX_QUESTION_IMAGE_BYTES
  );
}

export async function drawSimilarPicture(args: {
  board: Board;
  grade: Grade;
  subject: string;
  brief: string;
  reference?: readonly AiMedia[];
  deadline: number;
}): Promise<AiMedia | null> {
  const brief = clamp(args.brief, PICTURE_BRIEF_CHARS);
  if (!brief) return null;
  const reference = (args.reference ?? [])
    .filter((media) => media.mimeType.startsWith('image/'))
    .slice(0, MAX_REFERENCES);
  try {
    const picture = await generateImage({
      system: similarPictureSystemPrompt(args.board, args.grade),
      user: similarPictureHumanPrompt({
        subject: clamp(args.subject, SUBJECT_CHARS),
        brief,
        reference: reference.length > 0,
      }),
      ...(reference.length ? { images: [...reference] } : {}),
      timeoutMs: PICTURE_TIMEOUT_MS,
      deadline: args.deadline,
      surface: 'similar_picture',
    });
    if (!isStorablePicture(picture)) {
      logger.warn('similar-questions: a drawn picture cannot be stored', {
        mimeType: picture.mimeType,
        bytes: picture.data.length,
      });
      return null;
    }
    return picture;
  } catch (err) {
    logger.warn('similar-questions: a picture could not be drawn', {
      err: err instanceof Error ? err.name : String(err),
    });
    return null;
  }
}
