/**
 * TEAM drafting for one question — the paper editor's and the Author page's
 * "Generate TEAM with AI" and "↻ Rewrite".
 *
 * Text-only and short, so LOW thinking and the default output cap. Teacher
 * content is semi-trusted: Layer 1 screens it before the model sees it, and
 * Layer 2 screens everything that comes back before any of it is saved. A trip
 * on either side throws rather than saving — there is no student here to route
 * to manual review, and the teacher can simply write that part themself.
 *
 * Which parts to draft, and how a draft merges into what the teacher wrote,
 * are pure rules in `../paperAuthoring.ts`; this file is only the model call.
 */

import type { Board, Grade } from '@cwy/config';
import type { TeamPart } from '@cwy/config/contracts';
import {
  generateJson,
  isOpenRouterConfigured,
  OpenRouterNotConfigured,
  type AiMedia,
} from './providers/openrouter';
import { teamDraftHumanPrompt, teamDraftSystemPrompt } from './prompts';
import { teamDraftJsonSchema, teamDraftSchema } from './schemas';
import { screenInput, screenOutput } from './guardrails';
import { clamp } from './textguard';
import type { TeamDraft } from '../paperAuthoring';

/**
 * A full TEAM with a worked explanation of up to six steps, plus the model's
 * own reasoning, which counts against the cap.
 */
export const TEAM_MAX_OUTPUT_TOKENS = 4_096;

/** Thrown when either guardrail layer refuses the content. Routes answer 422. */
export class AiContentRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiContentRefused';
  }
}

/** A question is a paragraph, not a document; this is far past any real one. */
const QUESTION_LIMIT = 4_000;
const ANSWER_LIMIT = 4_000;

export async function draftTeamParts(args: {
  board: Board;
  grade: Grade;
  parts: readonly TeamPart[];
  /** Subject · Topic · Sub-topic, as far as it is known. */
  syllabus: string;
  type: string;
  marks: number;
  wordLimit: number | null;
  question: string;
  options?: string[] | null;
  correctOptionIdx?: number | null;
  /** The teacher's own model answer, as context when A is not being drafted. */
  teacherAnswer?: string | null;
  /** The question's figures: a question about a diagram cannot be solved without it. */
  figures?: AiMedia[];
  /** When `figures` is the whole uploaded paper: the pages the figure is on. */
  figurePages?: number[];
}): Promise<TeamDraft> {
  // Fail fast. Without a key the provider would throw on every attempt, and
  // each throw looks transient to the retry ladder.
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();

  const question = clamp(args.question.trim(), QUESTION_LIMIT, { surface: 'team' });
  const options = (args.options ?? []).map((o) => o.trim()).filter(Boolean);
  const teacherAnswer = args.teacherAnswer?.trim()
    ? clamp(args.teacherAnswer.trim(), ANSWER_LIMIT, { surface: 'team' })
    : null;

  // Layer 1.
  if (
    screenInput([question, ...options, teacherAnswer ?? ''].join('\n'), { surface: 'paper' })
      .tripped
  ) {
    throw new AiContentRefused(
      'This question could not be sent to the AI. Write its TEAM yourself.',
    );
  }

  const result = await generateJson({
    system: teamDraftSystemPrompt(args.board, args.grade),
    user: teamDraftHumanPrompt({
      ...args,
      question,
      options: options.length ? options : null,
      teacherAnswer,
      figure: Boolean(args.figures?.length),
      figurePages: args.figures?.length ? args.figurePages : undefined,
    }),
    ...(args.figures?.length ? { images: args.figures } : {}),
    schema: teamDraftSchema,
    responseJsonSchema: teamDraftJsonSchema,
    maxOutputTokens: TEAM_MAX_OUTPUT_TOKENS,
    reasoningEffort: 'low',
    surface: 'team',
  });

  // Layer 2, over everything that could be saved.
  const everything = [
    result.lightHint,
    result.strongHint,
    result.theory,
    ...result.workedSteps.flatMap((s) => [s.step, s.explanation]),
    result.answer,
    ...result.markingScheme.map((s) => s.step),
    ...result.mistakes,
  ].join(' ');
  if (screenOutput(everything, { surface: 'paper' }).tripped) {
    throw new AiContentRefused('The AI draft could not be safely saved. Write this part yourself.');
  }

  const explanation = [
    result.theory.trim(),
    ...result.workedSteps
      .filter((s) => s.explanation.trim())
      .map(
        (s, i) => `${i + 1}. ${s.step.trim() ? `${s.step.trim()} — ` : ''}${s.explanation.trim()}`,
      ),
  ]
    .filter(Boolean)
    .join('\n');

  return {
    lightHint: result.lightHint,
    strongHint: result.strongHint,
    explanation,
    answer: result.answer,
    markingScheme: result.markingScheme,
    mistakes: result.mistakes,
  };
}
