/**
 * A similar question's own picture.
 *
 * "Identify the asana" cannot be given a similar question that shows the same
 * asana: the same picture is the same question, however it is reworded. So
 * the drafting call may describe a NEW picture for a sibling (`pictureBrief`,
 * case (b) of the figure note in ./prompts), and it is drawn here, by the
 * image model, with the row's figure attached as a guide to style.
 *
 * Bounded like every AI call: the brief is clamped before the prompt is built,
 * the call runs through the provider's one retry ladder under the drafting
 * deadline, and a picture is accepted only as a type and size a question
 * picture may be. Never throws: a picture that cannot be drawn is a draft the
 * caller drops, because the question cannot be answered without it.
 *
 * What is drawn is checked like any drafted key — an MCQ is solved again
 * looking at the new picture (`keepCheckedDrafts`) — and the teacher sees it
 * in the editor before it reaches a student.
 */
import { logger, type Board, type Grade } from '@cwy/config';
import { MAX_QUESTION_IMAGE_BYTES, QUESTION_IMAGE_CONTENT_TYPES } from '@cwy/config/contracts';
import { generateImage, type AiMedia } from './providers/openrouter';
import { similarPictureHumanPrompt, similarPictureSystemPrompt } from './prompts';

/** Enough to say what one picture shows; a brief longer than this is not one picture. */
export const PICTURE_BRIEF_CHARS = 600;
/** A picture takes ~10s to draw; this is one attempt's ceiling, not the expected time. */
const PICTURE_TIMEOUT_MS = 60_000;
/** The row's figures that go with the call as a guide to style. */
const MAX_REFERENCES = 2;
const SUBJECT_CHARS = 120;

const clamp = (s: string, n: number): string => s.replace(/\s+/g, ' ').trim().slice(0, n);

/** True for a picture a question may carry: an allowed type, within the size limit. */
export function isStorablePicture(picture: AiMedia): boolean {
  return (
    (QUESTION_IMAGE_CONTENT_TYPES as readonly string[]).includes(picture.mimeType) &&
    picture.data.length > 0 &&
    picture.data.length <= MAX_QUESTION_IMAGE_BYTES
  );
}

/**
 * Draw the picture `brief` describes, or null. `reference` is the row's
 * figure as the drafting call saw it; only pictures go with the call — a row
 * whose figure is still a place in the uploaded PDF is drawn without one.
 */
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
