/**
 * Similar questions — what a student meets at tries 2 and 3 instead of the same
 * question again (docs/attempt-journey).
 *
 * Drafted while a teacher's upload is read, after the paper is solved and
 * tagged, so the teacher reviews them with the rest of the paper; and again on
 * demand for one row, from the editor. The system prompt is a fixed base with
 * the paper's subject-and-class guidance from ./subject-prompts in its middle.
 *
 * Every draft must pass three gates before anyone sees it:
 *
 *  1. `similarQuestionProblem` — the editor's and publish's own rule: text, a
 *     well-formed option set for an MCQ, an answer for a written question, and
 *     not the source's wording or option set again.
 *  2. Layer 2 (`screenOutput`), per draft, so one poisoned draft cannot cost a
 *     paper the rest.
 *  3. For an MCQ, the answer check: a second call solves the draft without its
 *     key, and a draft whose two answers disagree is dropped. A dropped draft
 *     costs a try that asks the paper's question again; a wrong key would mark
 *     every student who meets it.
 *
 * Nothing here throws for one bad chunk: drafting is an extra on top of a read
 * paper, so a failure leaves rows without similar questions — which publish
 * accepts, and the editor can draft again — never a lost upload.
 */
import { z } from 'zod';
import { logger, type Board, type Grade } from '@cwy/config';
import {
  SIMILAR_PER_QUESTION,
  similarQuestionProblem,
  type QuestionType,
  type SimilarQuestionItem,
} from '@cwy/config/contracts';
import {
  MULTIMODAL_TIMEOUT_MS,
  OpenRouterNotConfigured,
  generateJson,
  isOpenRouterConfigured,
  type AiMedia,
} from './providers/openrouter';
import {
  similarCheckHumanPrompt,
  similarCheckSystemPrompt,
  similarQuestionsHumanPrompt,
  similarQuestionsSystemPrompt,
  type SimilarPromptQuestion,
} from './prompts';
import { screenInput, screenOutput } from './guardrails';
import { subjectGuidanceFor } from './subject-prompts';
import { toSourceNotation, usesLatex } from './plainMath';

/** Questions per drafting call: small enough to finish well inside one attempt's timeout. */
export const SIMILAR_CHUNK_SIZE = 6;
/** Calls in flight at once — the extract queue is serial, so this is the whole load. */
export const SIMILAR_CONCURRENCY = 3;
/**
 * Drafting's own budget, after the paper's solve and tagging have spent theirs.
 * A 60-question paper is ten chunks: four rounds at three-wide.
 */
export const SIMILAR_BUDGET_MS = 300_000;
/** Six questions × two drafts with their TEAM, plus the model's own reasoning. */
export const SIMILAR_MAX_OUTPUT_TOKENS = 24_000;
export const SIMILAR_CHECK_MAX_OUTPUT_TOKENS = 8_000;

const QUESTION_CHARS = 1_200;
const ANSWER_CHARS = 800;
const OPTION_CHARS = 200;
const MAX_OPTIONS = 6;
const SUBJECT_CHARS = 120;

// The JSON Schemas constrain what the model emits; the Zod schemas are what
// actually validate it. Kept adjacent so the two cannot drift. Every field is
// required, with null for "not an MCQ": OpenRouter's Gemini path dropped
// optional MCQ fields in live tests (see paperSolveResponseJsonSchema).

/** Permissive per draft, like the paper solve: one malformed draft must not discard its chunk. */
export const similarQuestionsResponseSchema = z.object({
  items: z
    .array(z.object({ ref: z.string().trim().max(12), similar: z.array(z.unknown()).default([]) }))
    .default([]),
});
export type SimilarQuestionsResponse = z.infer<typeof similarQuestionsResponseSchema>;

export const similarQuestionsJsonSchema = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ref: { type: 'string' },
          similar: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                question: { type: 'string' },
                options: { type: ['array', 'null'], items: { type: 'string' } },
                correctOptionIdx: { type: ['integer', 'null'] },
                answer: { type: 'string' },
                lightHint: { type: 'string' },
                explanation: { type: 'string' },
                markingScheme: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { step: { type: 'string' }, marks: { type: 'number' } },
                    required: ['step', 'marks'],
                  },
                },
                mistakes: { type: 'array', items: { type: 'string' } },
              },
              required: [
                'question',
                'options',
                'correctOptionIdx',
                'answer',
                'lightHint',
                'explanation',
                'markingScheme',
                'mistakes',
              ],
            },
          },
        },
        required: ['ref', 'similar'],
      },
    },
  },
  required: ['items'],
} as const;

export const similarCheckResponseSchema = z.object({
  answers: z
    .array(z.object({ ref: z.string().trim().max(12), correctOptionIdx: z.number().int() }))
    .default([]),
});
export type SimilarCheckResponse = z.infer<typeof similarCheckResponseSchema>;

export const similarCheckJsonSchema = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: { ref: { type: 'string' }, correctOptionIdx: { type: 'integer' } },
        required: ['ref', 'correctOptionIdx'],
      },
    },
  },
  required: ['answers'],
} as const;

const clamp = (s: string, n: number): string => s.replace(/\s+/g, ' ').trim().slice(0, n);
const rawText = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** A paper row as drafting reads it. */
export interface SimilarSource {
  index: number;
  type: QuestionType;
  question: string;
  options?: string[] | null;
  answer: string;
  marks: number | null;
  /**
   * The question's figures. A row with any is drafted on its own call with
   * them attached, because its similar questions are shown with the same
   * figure and have to be written — and checked — looking at it.
   */
  figures?: AiMedia[];
  /**
   * When `figures` is the whole uploaded paper rather than a crop: the pages
   * the figure is printed on, so the model knows where to look.
   */
  figurePages?: number[];
}

/**
 * One raw draft, normalised — or null when it fails the publish rule or the
 * output screen. Exported so the acceptance rules are tested directly.
 */
export function normalizeSimilarDraft(
  raw: unknown,
  source: SimilarSource,
): SimilarQuestionItem | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const isMcq = source.type === 'MCQ';
  // Every field in the source's notation: plain text for a plain-text paper,
  // whatever the model wrapped in $ signs (`toSourceNotation`).
  const latex = usesLatex([source.question, ...(source.options ?? [])].join(' '));
  const text = (v: unknown): string => toSourceNotation(rawText(v), latex);

  const options = isMcq && Array.isArray(record.options) ? record.options.map(text) : null;
  const idx = record.correctOptionIdx;
  const correctOptionIdx = isMcq && typeof idx === 'number' && Number.isInteger(idx) ? idx : null;

  const marks = source.marks ?? 1;
  const scheme = isMcq
    ? []
    : (Array.isArray(record.markingScheme) ? record.markingScheme : [])
        .map((s) => ({
          step: text((s as { step?: unknown })?.step),
          marks: Number((s as { marks?: unknown })?.marks),
        }))
        .filter((s) => s.step && Number.isFinite(s.marks) && s.marks > 0);
  // A scheme that does not total the marks is dropped, not the draft: grading
  // then marks against the model answer, as it does for any row without one.
  const schemeTotal = scheme.reduce((sum, s) => sum + s.marks, 0);

  const draft: SimilarQuestionItem = {
    question: text(record.question),
    answer:
      text(record.answer) ||
      (options && correctOptionIdx !== null ? (options[correctOptionIdx] ?? '') : ''),
    options,
    correctOptionIdx,
    lightHint: text(record.lightHint),
    explanation: text(record.explanation),
    markingScheme: Math.abs(schemeTotal - marks) < 1e-9 ? scheme : [],
    mistakes: (Array.isArray(record.mistakes) ? record.mistakes.map(text) : []).filter(Boolean),
  };

  if (similarQuestionProblem({ ...source, options: source.options ?? null }, draft)) return null;

  const screened = [
    draft.question,
    ...(draft.options ?? []),
    draft.answer,
    draft.lightHint,
    draft.explanation,
    ...(draft.mistakes ?? []),
  ].join(' ');
  if (screenOutput(screened, { surface: 'similar_questions' }).tripped) return null;
  return draft;
}

/** Run `task` over `items`, at most `width` at a time, in order of completion. */
async function inPool<T>(items: T[], width: number, task: (item: T) => Promise<void>) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await task(item);
    }
  });
  await Promise.all(lanes);
}

/**
 * Solve each MCQ draft again without its key; keep only the drafts whose two
 * answers agree. When the check cannot be run (a timeout, the budget spent),
 * the drafts are kept as written and the teacher's review is the check — the
 * call is logged so an operator can see how often that happens.
 */
async function keepCheckedDrafts(args: {
  board: Board;
  grade: Grade;
  drafts: Map<number, SimilarQuestionItem[]>;
  sources: Map<number, SimilarSource>;
  deadline: number;
  /** The figure every question in this check refers to, when the chunk had one. */
  figures?: AiMedia[];
  figurePages?: number[];
}): Promise<void> {
  const refs = new Map<string, { index: number; draft: SimilarQuestionItem }>();
  const questions: { ref: string; text: string; options: string[] }[] = [];
  for (const [index, drafts] of args.drafts) {
    if (args.sources.get(index)?.type !== 'MCQ') continue;
    for (const draft of drafts) {
      const ref = `C${questions.length + 1}`;
      refs.set(ref, { index, draft });
      questions.push({
        ref,
        text: clamp(draft.question, QUESTION_CHARS),
        options: (draft.options ?? []).map((o) => clamp(o, OPTION_CHARS)),
      });
    }
  }
  if (questions.length === 0) return;

  let checked: SimilarCheckResponse;
  try {
    checked = await generateJson({
      system: similarCheckSystemPrompt(args.board, args.grade),
      user: similarCheckHumanPrompt({
        questions,
        figure: Boolean(args.figures?.length),
        figurePages: args.figurePages,
      }),
      ...(args.figures?.length ? { images: args.figures } : {}),
      schema: similarCheckResponseSchema,
      responseJsonSchema: similarCheckJsonSchema,
      maxOutputTokens: SIMILAR_CHECK_MAX_OUTPUT_TOKENS,
      timeoutMs: MULTIMODAL_TIMEOUT_MS,
      deadline: args.deadline,
      surface: 'similar_check',
    });
  } catch (err) {
    logger.warn('similar-questions: answer check unavailable; drafts kept for review', {
      drafts: questions.length,
      err: err instanceof Error ? err.name : String(err),
    });
    return;
  }

  const verdict = new Map(checked.answers.map((a) => [a.ref.toUpperCase(), a.correctOptionIdx]));
  let dropped = 0;
  for (const [ref, { index, draft }] of refs) {
    // No verdict for a draft is a disagreement, not a pass.
    if (verdict.get(ref) === draft.correctOptionIdx) continue;
    const kept = (args.drafts.get(index) ?? []).filter((d) => d !== draft);
    args.drafts.set(index, kept);
    dropped += 1;
  }
  if (dropped) logger.info('similar-questions: drafts dropped by the answer check', { dropped });
}

/**
 * Draft up to `SIMILAR_PER_QUESTION` similar questions for each source row.
 *
 * Returns what survived the gates, by row index; a row absent from the map got
 * none. Throws `OpenRouterNotConfigured` without a key (the caller decides what
 * that means for its surface); every other failure is per chunk and logged.
 */
export async function draftSimilarQuestions(args: {
  board: Board;
  grade: Grade;
  /** `Subject.slug`, which picks the subject-and-class prompt. */
  subjectSlug: string | null;
  subjectName: string;
  sources: readonly SimilarSource[];
  deadline: number;
}): Promise<Map<number, SimilarQuestionItem[]>> {
  if (!isOpenRouterConfigured()) throw new OpenRouterNotConfigured();
  const out = new Map<number, SimilarQuestionItem[]>();
  const system = similarQuestionsSystemPrompt(
    args.board,
    args.grade,
    subjectGuidanceFor(args.subjectSlug, args.grade),
  );
  const subject = clamp(args.subjectName, SUBJECT_CHARS);

  // Layer 1, per row: an extracted PDF is content from outside this prompt,
  // and one hostile row must not cost the others their similar questions.
  const sources = args.sources.filter((source) => {
    const body = [source.question, ...(source.options ?? []), source.answer].join('\n');
    return source.question.trim() && !screenInput(body, { surface: 'similar_questions' }).tripped;
  });
  // A row with a figure is a chunk of its own: its figure goes with the call,
  // and one call's images must all belong to one question.
  const plain = sources.filter((source) => !source.figures?.length);
  const chunks: SimilarSource[][] = sources
    .filter((source) => source.figures?.length)
    .map((source) => [source]);
  for (let i = 0; i < plain.length; i += SIMILAR_CHUNK_SIZE) {
    chunks.push(plain.slice(i, i + SIMILAR_CHUNK_SIZE));
  }

  await inPool(chunks, SIMILAR_CONCURRENCY, async (chunk) => {
    const figures = chunk.length === 1 ? chunk[0]!.figures : undefined;
    const figurePages = figures?.length ? chunk[0]!.figurePages : undefined;
    const byRef = new Map<string, SimilarSource>();
    const questions: SimilarPromptQuestion[] = chunk.map((source, i) => {
      const ref = `Q${i + 1}`;
      byRef.set(ref, source);
      return {
        ref,
        type: source.type,
        marks: source.marks ?? 1,
        text: clamp(source.question, QUESTION_CHARS),
        options:
          source.type === 'MCQ'
            ? (source.options ?? []).slice(0, MAX_OPTIONS).map((o) => clamp(o, OPTION_CHARS))
            : [],
        answer: clamp(source.answer, ANSWER_CHARS),
        figure: Boolean(source.figures?.length),
        figurePages: source.figures?.length ? source.figurePages : undefined,
      };
    });

    let response: SimilarQuestionsResponse;
    try {
      response = await generateJson({
        system,
        user: similarQuestionsHumanPrompt({ subject, questions }),
        ...(figures?.length ? { images: figures } : {}),
        schema: similarQuestionsResponseSchema,
        responseJsonSchema: similarQuestionsJsonSchema,
        maxOutputTokens: SIMILAR_MAX_OUTPUT_TOKENS,
        timeoutMs: MULTIMODAL_TIMEOUT_MS,
        deadline: args.deadline,
        surface: 'similar_questions',
      });
    } catch (err) {
      logger.warn('similar-questions: a chunk could not be drafted', {
        rows: chunk.map((s) => s.index),
        err: err instanceof Error ? err.name : String(err),
      });
      return;
    }

    const drafts = new Map<number, SimilarQuestionItem[]>();
    const sourceByIndex = new Map(chunk.map((s) => [s.index, s]));
    for (const entry of response.items) {
      const source = byRef.get(entry.ref.toUpperCase());
      if (!source || drafts.has(source.index)) continue;
      const kept: SimilarQuestionItem[] = [];
      for (const raw of entry.similar) {
        const draft = normalizeSimilarDraft(raw, source);
        // Two siblings with the same wording are one question asked twice.
        if (!draft || kept.some((k) => k.question === draft.question)) continue;
        kept.push(draft);
        if (kept.length >= SIMILAR_PER_QUESTION) break;
      }
      drafts.set(source.index, kept);
    }

    await keepCheckedDrafts({
      board: args.board,
      grade: args.grade,
      drafts,
      sources: sourceByIndex,
      deadline: args.deadline,
      figures,
      figurePages,
    });
    for (const [index, kept] of drafts) if (kept.length) out.set(index, kept);
  });

  return out;
}
