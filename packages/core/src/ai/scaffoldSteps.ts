/**
 * The Pink rung: the question broken into steps, written for the question
 * itself.
 *
 * The ladder gives a hint after the first wrong try, a video and a theory note
 * after the second, and when the third is wrong too the question closes in
 * Pink and opens its scaffold. CWY's authored scaffold covers a sub-topic, and
 * almost none are written yet, so on its own the rung was a promise. This
 * walks the student up THIS question from the idea it rests on, beside the
 * authored levels whenever there are some, never instead of them.
 *
 * The same shape as the theory note (`theoryHint.ts`): asked for separately
 * once the question is Pink, so the attempt response never waits on a model,
 * and every failure leaves the authored scaffold as the answer.
 *
 * The question is closed, but the paper is still open and the task card it
 * became is reattempted later, so the answer must not reach the student by
 * this route either. The model is never given the key, and on top of both
 * guardrail layers a deterministic check drops any sentence that quotes an
 * option, any step whose title does, and the whole scaffold when its title
 * does.
 *
 * A question with a picture is broken down looking at it, and a step may ask
 * for a visual: the question's picture again, or new illustrations — one, or
 * a pair to compare — that ./scaffoldPictures draws afterwards in the worker.
 * A visual whose caption or brief quotes an option is dropped like a sentence.
 */

import { z } from 'zod';
import type { Board, Grade, ScaffoldSteps, ScaffoldVisual } from '@cwy/config';
import {
  MULTIMODAL_TIMEOUT_MS,
  OpenRouterNotConfigured,
  generateJson,
  isOpenRouterConfigured,
  type AiMedia,
} from './providers/openrouter';
import { scaffoldStepsHumanPrompt, scaffoldStepsSystemPrompt } from './prompts';
import { screenInput, screenOutput } from './guardrails';
import { quotesAnOption } from './videoHint';
import { sentencesWithoutOptionQuotes } from './theoryHint';

/** A title and five short steps. A runaway response is cut, not billed. */
export const SCAFFOLD_STEPS_MAX_OUTPUT_TOKENS = 900;
/** The same, with a visual and its briefs per step. */
export const SCAFFOLD_VISUAL_STEPS_MAX_OUTPUT_TOKENS = 2_000;
/** The question is closed and the authored scaffold already shows; past this, give up. */
const SCAFFOLD_STEPS_TIMEOUT_MS = 15_000;
/** Reading the question's picture as well takes longer. */
const SCAFFOLD_VISUAL_STEPS_TIMEOUT_MS = 30_000;
/** Steps that may carry drawn pictures: each is one or two pictures to pay for. */
export const MAX_DRAWN_VISUALS = 2;
/** The question's pictures attached to the call. */
const MAX_FIGURES = 3;
const CAPTION_CHARS = 120;
const BRIEF_CHARS = 600;

const QUESTION_CHARS = 1_200;
const OPTION_CHARS = 200;
const LABEL_CHARS = 120;
const MAX_OPTIONS = 6;
const MAX_STEPS = 5;
/** One step is a hint, not a scaffold. */
const MIN_STEPS = 2;

// The JSON Schema constrains what the model emits; the Zod schema is what
// actually validates it. Kept adjacent so the two cannot drift apart.
export const scaffoldStepsResponseSchema = z.object({
  title: z.string().trim().min(2).max(160),
  steps: z
    .array(
      z.object({
        title: z.string().trim().max(160),
        detail: z.string().trim().max(800),
        // Only asked for when the question has a picture; checked in
        // `visualWithoutOptionQuotes`, so anything malformed is just no visual.
        visual: z
          .object({
            kind: z.string().trim().max(20).catch('none'),
            pictures: z
              .array(
                z.object({
                  brief: z.string().max(2_000).catch(''),
                  caption: z.string().max(400).catch(''),
                }),
              )
              .max(4)
              .catch([]),
          })
          .nullish()
          .catch(null),
      }),
    )
    .default([]),
});
export type ScaffoldStepsResponse = z.infer<typeof scaffoldStepsResponseSchema>;

export const scaffoldStepsJsonSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['title', 'detail'],
      },
    },
  },
  required: ['title', 'steps'],
} as const;

/** The same, with each step's visual — for a question with a picture. */
export const scaffoldVisualStepsJsonSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          detail: { type: 'string' },
          visual: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['none', 'question', 'picture', 'compare'] },
              pictures: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { brief: { type: 'string' }, caption: { type: 'string' } },
                  required: ['brief', 'caption'],
                },
              },
            },
            required: ['kind', 'pictures'],
          },
        },
        required: ['title', 'detail', 'visual'],
      },
    },
  },
  required: ['title', 'steps'],
} as const;

const clamp = (s: string, n: number): string => s.trim().slice(0, n);
const oneLine = (s: string, n: number): string => s.replace(/\s+/g, ' ').trim().slice(0, n);

type RawVisual = ScaffoldStepsResponse['steps'][number]['visual'];

/**
 * A step's visual as it may be kept, or null: the kind it says with the
 * pictures that kind needs (none for `question`, one for `picture`, two for
 * `compare`), each with a brief and a caption — and none of them quoting an
 * option, which a drawing of it would show as plainly as words.
 */
export function visualWithoutOptionQuotes(
  raw: RawVisual,
  options: readonly string[],
): ScaffoldVisual | null {
  if (!raw) return null;
  const kind = raw.kind;
  if (kind === 'question') return { kind, pictures: [] };
  if (kind !== 'picture' && kind !== 'compare') return null;
  const wanted = kind === 'picture' ? 1 : 2;
  const pictures = raw.pictures
    .map((picture) => ({
      brief: oneLine(picture.brief, BRIEF_CHARS),
      caption: oneLine(picture.caption, CAPTION_CHARS),
    }))
    .filter((picture) => picture.brief && picture.caption);
  if (pictures.length < wanted) return null;
  const kept = pictures.slice(0, wanted);
  if (kept.some((p) => quotesAnOption(p.brief, options) || quotesAnOption(p.caption, options))) {
    return null;
  }
  return { kind, pictures: kept };
}

/**
 * The model's steps with every part that quotes an option taken out, or null
 * when too little is left to climb: a title that quotes one discards the lot,
 * since it frames every step below it.
 */
export function stepsWithoutOptionQuotes(
  scaffold: ScaffoldStepsResponse,
  options: readonly string[],
): ScaffoldSteps | null {
  if (quotesAnOption(scaffold.title, options)) return null;
  let drawn = 0;
  const steps = scaffold.steps
    .map((step) => ({
      title: step.title.trim(),
      detail: sentencesWithoutOptionQuotes(step.detail, options),
      visual: visualWithoutOptionQuotes(step.visual, options),
    }))
    .filter((step) => step.title && step.detail && !quotesAnOption(step.title, options))
    .slice(0, MAX_STEPS)
    .map(({ visual, ...step }) => {
      // Pictures cost a drawing each; past the cap a step keeps its words.
      const draws = visual && visual.kind !== 'question';
      if (draws && drawn >= MAX_DRAWN_VISUALS) return step;
      if (draws) drawn += 1;
      return visual ? { ...step, visual } : step;
    });
  if (steps.length < MIN_STEPS) return null;
  return { title: scaffold.title, steps };
}

/**
 * The question in steps, or null when the exam should keep to the authored
 * scaffold: a guardrail tripped, or too little survived.
 *
 * Throws `OpenRouterNotConfigured` without a key and the provider's errors once its
 * retries are spent; the route treats every throw as "fall back".
 */
export async function scaffoldStepsFor(args: {
  board: Board;
  grade: Grade;
  subject: string;
  topic: string;
  subtopic: string;
  question: string;
  options: string[];
  /**
   * The question's pictures. With any, the model reads them and may give a
   * step a visual; without, the steps are asked for exactly as before.
   */
  figures?: readonly AiMedia[];
}): Promise<ScaffoldSteps | null> {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();
  const figures = (args.figures ?? [])
    .filter((media) => media.mimeType.startsWith('image/'))
    .slice(0, MAX_FIGURES);
  const pictured = figures.length > 0;

  const input = {
    subject: clamp(args.subject, LABEL_CHARS),
    topic: clamp(args.topic, LABEL_CHARS),
    subtopic: clamp(args.subtopic, LABEL_CHARS),
    question: clamp(args.question, QUESTION_CHARS),
    options: args.options.slice(0, MAX_OPTIONS).map((o) => clamp(o, OPTION_CHARS)),
  };
  if (!input.question) return null;

  // Layer 1. Question text is teacher- or CWY-authored, not the student's —
  // but a school's own upload is still content from outside this prompt.
  const everythingIn = [
    input.subject,
    input.topic,
    input.subtopic,
    input.question,
    ...input.options,
  ];
  if (screenInput(everythingIn.join('\n'), { surface: 'scaffold_steps' }).tripped) return null;

  const result = await generateJson({
    system: scaffoldStepsSystemPrompt(args.board, args.grade, { pictures: pictured }),
    user: scaffoldStepsHumanPrompt(input),
    ...(pictured ? { images: figures } : {}),
    schema: scaffoldStepsResponseSchema,
    responseJsonSchema: pictured ? scaffoldVisualStepsJsonSchema : scaffoldStepsJsonSchema,
    maxOutputTokens: pictured
      ? SCAFFOLD_VISUAL_STEPS_MAX_OUTPUT_TOKENS
      : SCAFFOLD_STEPS_MAX_OUTPUT_TOKENS,
    reasoningEffort: 'low',
    timeoutMs: pictured
      ? Math.min(SCAFFOLD_VISUAL_STEPS_TIMEOUT_MS, MULTIMODAL_TIMEOUT_MS)
      : SCAFFOLD_STEPS_TIMEOUT_MS,
    surface: 'scaffold_steps',
  });
  // A visual is only ever asked of a question with a picture.
  if (!pictured) for (const step of result.steps) step.visual = null;

  // Layer 2, over every field: one trip discards the lot.
  const everythingOut = [
    result.title,
    ...result.steps.flatMap((step) => [
      step.title,
      step.detail,
      ...(step.visual?.pictures ?? []).flatMap((picture) => [picture.brief, picture.caption]),
    ]),
  ].join('\n');
  if (screenOutput(everythingOut, { surface: 'scaffold_steps' }).tripped) return null;

  return stepsWithoutOptionQuotes(result, input.options);
}
