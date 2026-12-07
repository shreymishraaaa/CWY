import { z } from 'zod';
import { logger, type Board, type Grade } from '@cwy/config';
import type { MarkingStepDTO, QuestionType } from '@cwy/config/contracts';
import {
  MULTIMODAL_TIMEOUT_MS,
  OpenRouterNotConfigured,
  generateJson,
  isOpenRouterConfigured,
} from './providers/openrouter';
import {
  markingSchemeHumanPrompt,
  markingSchemeSystemPrompt,
  type MarkingSchemePromptQuestion,
} from './prompts';
import { screenInput, screenOutput } from './guardrails';
import { inPool } from './pool';
import { fitScheme } from '../paperAuthoring';

export const SCHEME_CHUNK_SIZE = 10;
export const SCHEME_CONCURRENCY = 3;
export const SCHEME_BUDGET_MS = 180_000;
export const SCHEME_MAX_OUTPUT_TOKENS = 12_000;

const QUESTION_CHARS = 1_500;
const ANSWER_CHARS = 2_500;
const SUBJECT_CHARS = 120;
const STEP_CHARS = 300;
const MAX_STEPS = 20;

export const markingSchemeResponseSchema = z.object({
  items: z
    .array(
      z.object({
        ref: z.string().trim().max(12),
        markingScheme: z.array(z.unknown()).default([]),
      }),
    )
    .default([]),
});
export type MarkingSchemeResponse = z.infer<typeof markingSchemeResponseSchema>;

export const markingSchemeJsonSchema = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ref: { type: 'string' },
          markingScheme: {
            type: 'array',
            items: {
              type: 'object',
              properties: { step: { type: 'string' }, marks: { type: 'number' } },
              required: ['step', 'marks'],
            },
          },
        },
        required: ['ref', 'markingScheme'],
      },
    },
  },
  required: ['items'],
} as const;

export interface SchemeSource {
  index: number;
  type: QuestionType;
  marks: number | null;
  question: string;
  answer: string;
}

const clampText = (s: string, n: number): string => s.replace(/\s+/g, ' ').trim().slice(0, n);

export function normalizeScheme(raw: readonly unknown[], marks: number): MarkingStepDTO[] {
  const steps = raw.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const record = entry as { step?: unknown; marks?: unknown };
    const step = typeof record.step === 'string' ? clampText(record.step, STEP_CHARS) : '';
    const value = Number(record.marks);
    return step ? [{ step, marks: Number.isFinite(value) && value > 0 ? value : 0 }] : [];
  });
  return fitScheme(steps.slice(0, MAX_STEPS), marks);
}

export async function draftMarkingSchemes(args: {
  board: Board;
  grade: Grade;
  subjectName: string;
  sources: readonly SchemeSource[];
  deadline: number;
}): Promise<Map<number, MarkingStepDTO[]>> {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();
  const out = new Map<number, MarkingStepDTO[]>();
  const system = markingSchemeSystemPrompt(args.board, args.grade);
  const subject = clampText(args.subjectName, SUBJECT_CHARS);

  const sources = args.sources.filter(
    (source) =>
      source.type !== 'MCQ' &&
      source.question.trim() &&
      !screenInput(`${source.question}\n${source.answer}`, { surface: 'marking_scheme' }).tripped,
  );
  const chunks: SchemeSource[][] = [];
  for (let i = 0; i < sources.length; i += SCHEME_CHUNK_SIZE) {
    chunks.push(sources.slice(i, i + SCHEME_CHUNK_SIZE));
  }

  let failure: unknown = null;
  await inPool(chunks, SCHEME_CONCURRENCY, async (chunk) => {
    const byRef = new Map<string, SchemeSource>();
    const questions: MarkingSchemePromptQuestion[] = chunk.map((source, i) => {
      const ref = `Q${i + 1}`;
      byRef.set(ref, source);
      return {
        ref,
        type: source.type,
        marks: source.marks ?? 1,
        text: clampText(source.question, QUESTION_CHARS),
        answer: clampText(source.answer, ANSWER_CHARS),
      };
    });

    let response: MarkingSchemeResponse;
    try {
      response = await generateJson({
        system,
        user: markingSchemeHumanPrompt({ subject, questions }),
        schema: markingSchemeResponseSchema,
        responseJsonSchema: markingSchemeJsonSchema,
        maxOutputTokens: SCHEME_MAX_OUTPUT_TOKENS,
        reasoningEffort: 'low',
        timeoutMs: MULTIMODAL_TIMEOUT_MS,
        deadline: args.deadline,
        surface: 'marking_scheme',
      });
    } catch (err) {
      failure = err;
      logger.warn('marking-schemes: a chunk could not be drafted', {
        rows: chunk.map((s) => s.index),
        err: err instanceof Error ? err.name : String(err),
      });
      return;
    }

    for (const entry of response.items) {
      const source = byRef.get(entry.ref.toUpperCase());
      if (!source || out.has(source.index)) continue;
      const scheme = normalizeScheme(entry.markingScheme, source.marks ?? 1);
      if (scheme.length === 0) continue;
      if (
        screenOutput(scheme.map((s) => s.step).join(' '), { surface: 'marking_scheme' }).tripped
      ) {
        continue;
      }
      out.set(source.index, scheme);
    }
  });

  if (out.size === 0 && failure) throw failure;
  return out;
}
