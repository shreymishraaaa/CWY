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

export const TEAM_MAX_OUTPUT_TOKENS = 4_096;

export class AiContentRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiContentRefused';
  }
}

const QUESTION_LIMIT = 4_000;
const ANSWER_LIMIT = 4_000;

export async function draftTeamParts(args: {
  board: Board;
  grade: Grade;
  parts: readonly TeamPart[];
  syllabus: string;
  type: string;
  marks: number;
  wordLimit: number | null;
  question: string;
  options?: string[] | null;
  correctOptionIdx?: number | null;
  teacherAnswer?: string | null;
  figures?: AiMedia[];
  figurePages?: number[];
}): Promise<TeamDraft> {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();

  const question = clamp(args.question.trim(), QUESTION_LIMIT, { surface: 'team' });
  const options = (args.options ?? []).map((o) => o.trim()).filter(Boolean);
  const teacherAnswer = args.teacherAnswer?.trim()
    ? clamp(args.teacherAnswer.trim(), ANSWER_LIMIT, { surface: 'team' })
    : null;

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
