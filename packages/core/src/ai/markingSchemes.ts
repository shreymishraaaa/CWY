/**
 * Marking schemes for written questions — where a question's marks are, step
 * by step, which is what the grader marks a student's written answer against
 * (`gradeAnswer`'s MARKING SCHEME). A written question published without one
 * is marked against its model answer alone, so every one should have one.
 *
 * Drafted while an upload is read, from the answer the reader wrote — in the
 * same window as the similar questions, so the teacher reviews them with the
 * rest of the paper — and on demand in the paper editor, for one row or every
 * written row without one. One prompt for both, so a scheme means the same
 * thing wherever it was written.
 *
 * Text only, and batched: the model answer already says what a figure shows,
 * and a forty-question paper is four calls, not forty.
 *
 * Every scheme passes the same gates before it is kept:
 *
 *  1. Layer 1 per row (`screenInput`), so one hostile row costs only itself.
 *  2. `fitScheme` — whole or half marks that total the question exactly, the
 *     rule the editor holds a scheme to.
 *  3. Layer 2 per row (`screenOutput`).
 *
 * Nothing here throws for one bad chunk. A row left without a scheme still
 * publishes (marked against its answer, as before), and the editor can ask
 * again.
 */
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

/** Questions per call: a scheme is short, so a chunk can be larger than drafting's. */
export const SCHEME_CHUNK_SIZE = 10;
/** Calls in flight at once for one paper. */
export const SCHEME_CONCURRENCY = 3;
/**
 * An upload's scheme budget, spent beside its similar questions. A 60-question
 * paper is six chunks: two rounds at three-wide.
 */
export const SCHEME_BUDGET_MS = 180_000;
/** Ten schemes of up to a dozen steps, plus the model's own reasoning. */
export const SCHEME_MAX_OUTPUT_TOKENS = 12_000;

const QUESTION_CHARS = 1_500;
const ANSWER_CHARS = 2_500;
const SUBJECT_CHARS = 120;
const STEP_CHARS = 300;
/** `teacherPaperItemBody` holds a scheme to twenty steps. */
const MAX_STEPS = 20;

// The JSON Schema constrains what the model emits; the Zod schema is what
// actually validates it. Permissive per row: one malformed scheme must not
// discard its chunk.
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

/** A written question as the scheme writer reads it. */
export interface SchemeSource {
  index: number;
  type: QuestionType;
  marks: number | null;
  question: string;
  /** The model answer the scheme is built on — the reader's, or the teacher's. */
  answer: string;
}

const clampText = (s: string, n: number): string => s.replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * One raw scheme from the model, as a scheme the editor accepts: real steps,
 * in whole or half marks, totalling the question exactly (`fitScheme`). Empty
 * when nothing usable came back. Exported so the rule is tested directly.
 */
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

/**
 * Draft a marking scheme for each written source, keyed by its row index. A
 * row the AI could not write one for is simply absent from the result. When
 * every call failed, the last failure is thrown — a spent quota or a rejected
 * key is something the person asking should be told, not an empty answer.
 */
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

  // Layer 1, per row: an extracted PDF is content from outside this prompt.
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
        // The model answer is in the prompt: the task is to divide it into
        // marks, not to solve the paper again.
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
      // Layer 2, per row.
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
