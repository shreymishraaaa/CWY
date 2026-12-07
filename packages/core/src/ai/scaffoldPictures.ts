import { logger, type Board, type Grade, type ScaffoldSteps } from '@cwy/config';
import type { QuestionImageItem } from '@cwy/config/contracts';
import { generateImage, type AiMedia } from './providers/openrouter';
import { scaffoldPictureHumanPrompt, scaffoldPictureSystemPrompt } from './prompts';
import { isStorablePicture } from './similarPictures';

const PICTURE_TIMEOUT_MS = 60_000;
const SUBJECT_CHARS = 120;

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

export async function drawScaffoldPictures(args: {
  board: Board;
  grade: Grade;
  subject: string;
  steps: ScaffoldSteps;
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
