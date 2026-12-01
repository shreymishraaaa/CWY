/**
 * The pictures of a scaffold's steps — the Pink rung of a question with a
 * picture (./scaffoldSteps asks for them, and says what each must show).
 *
 * Drawn by the image model, once per question, in the worker: a student who
 * reaches the rung reads the steps at once and the pictures arrive after, and
 * a class that reaches it together pays for one drawing, not one each. Every
 * picture is an original made for CWY, so it carries no third party's licence.
 *
 * A pair to compare is drawn in order — the second looking at the first, so
 * the two are the same person drawn the same way and differ only where the
 * step says. A visual that cannot be drawn whole is marked failed and is not
 * shown: half a comparison compares nothing. Never throws.
 */
import { logger, type Board, type Grade, type ScaffoldSteps } from '@cwy/config';
import type { QuestionImageItem } from '@cwy/config/contracts';
import { generateImage, type AiMedia } from './providers/openrouter';
import { scaffoldPictureHumanPrompt, scaffoldPictureSystemPrompt } from './prompts';
import { isStorablePicture } from './similarPictures';

/** A picture takes ~10s to draw; this is one attempt's ceiling, not the expected time. */
const PICTURE_TIMEOUT_MS = 60_000;
const SUBJECT_CHARS = 120;

/** True while any drawn picture of the steps is neither stored nor given up on. */
export function scaffoldPicturesPending(steps: ScaffoldSteps | null | undefined): boolean {
  return Boolean(
    steps?.steps.some((step) =>
      step.visual?.pictures.some((picture) => !picture.key && !picture.failed),
    ),
  );
}

async function drawOne(args: {
  board: Board;
  grade: Grade;
  subject: string;
  brief: string;
  /** A pair's first picture, when this is its second. */
  partnerOf: AiMedia | null;
  deadline: number;
}): Promise<AiMedia | null> {
  try {
    const picture = await generateImage({
      system: scaffoldPictureSystemPrompt(args.board, args.grade),
      user: scaffoldPictureHumanPrompt({
        subject: args.subject,
        brief: args.brief,
        partner: Boolean(args.partnerOf),
      }),
      ...(args.partnerOf ? { images: [args.partnerOf] } : {}),
      timeoutMs: PICTURE_TIMEOUT_MS,
      deadline: args.deadline,
      surface: 'scaffold_picture',
    });
    return isStorablePicture(picture) ? picture : null;
  } catch (err) {
    logger.warn('scaffold-pictures: a picture could not be drawn', {
      err: err instanceof Error ? err.name : String(err),
    });
    return null;
  }
}

/**
 * Draw and store every picture of `steps` not yet drawn, and hand back the
 * steps with each picture's key — or `failed` on every picture of a visual
 * that could not be drawn whole. Pictures already stored are left as they are.
 */
export async function drawScaffoldPictures(args: {
  board: Board;
  grade: Grade;
  subject: string;
  steps: ScaffoldSteps;
  /** Keeps a drawn picture (`questionPictureStore`), owned by the question's workspace. */
  store: (picture: AiMedia) => Promise<QuestionImageItem>;
  deadline: number;
}): Promise<ScaffoldSteps> {
  const subject = args.subject.replace(/\s+/g, ' ').trim().slice(0, SUBJECT_CHARS);

  const steps = await Promise.all(
    args.steps.steps.map(async (step) => {
      const visual = step.visual;
      if (!visual || visual.kind === 'question') return step;
      if (visual.pictures.every((picture) => picture.key || picture.failed)) return step;

      const pictures = [...visual.pictures];
      let previous: AiMedia | null = null;
      for (const [i, picture] of pictures.entries()) {
        if (picture.key) continue;
        const drawn: AiMedia | null = await drawOne({
          board: args.board,
          grade: args.grade,
          subject,
          brief: picture.brief,
          // A pair's second picture is drawn looking at its first.
          partnerOf: i > 0 ? previous : null,
          deadline: args.deadline,
        });
        if (!drawn) {
          return {
            ...step,
            visual: { ...visual, pictures: pictures.map((p) => ({ ...p, failed: true })) },
          };
        }
        try {
          const stored = await args.store(drawn);
          pictures[i] = { ...picture, key: stored.key, width: stored.width, height: stored.height };
        } catch (err) {
          logger.warn('scaffold-pictures: a drawn picture could not be stored', {
            err: err instanceof Error ? err.name : String(err),
          });
          return {
            ...step,
            visual: { ...visual, pictures: pictures.map((p) => ({ ...p, failed: true })) },
          };
        }
        previous = drawn;
      }
      return { ...step, visual: { ...visual, pictures } };
    }),
  );
  return { ...args.steps, steps };
}
