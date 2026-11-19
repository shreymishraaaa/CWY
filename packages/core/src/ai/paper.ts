/**
 * Teacher custom-paper solver.
 *
 * A teacher uploads a question paper (PDF); the worker sends the original bytes
 * to the multimodal model through OpenRouter. This does two jobs in one model pass:
 *
 *   1. Extract every distinct question from the paper.
 *   2. Produce a correct, concise model answer for each, at the right syllabus
 *      level, plus progressive hints that never reveal the answer and a concept
 *      label used to group questions into subtopics at publish time.
 *
 * Like the doubt solver, the teacher explicitly asked for the answers, so they
 * are provided in full.
 *
 * **There is no Layer-1 screen here, and that is a property of the input, not an
 * omission.** Every other surface screens text before spending a model call;
 * this one hands over opaque PDF bytes, so there is nothing to pattern-match
 * until the model has already read them. The defence is `PAPER_INJECTION_GUARD`
 * inside the prompt plus the Layer-2 screen below. That screen is applied **per
 * item**, so one poisoned question cannot discard a 60-question paper — the
 * teacher gets a placeholder on that item only and fills it in by hand.
 */

import { logger, type Board, type Grade } from '@cwy/config';
import { paperFigureRefs, type PaperFigureRef } from '@cwy/config/contracts';
import {
  PAPER_BUDGET_MS,
  PAPER_MAX_OUTPUT_TOKENS,
  generateJson,
  type AiMedia,
} from './providers/openrouter';
import { paperHumanPrompt, paperSystemPrompt } from './prompts';
import { paperSolveResponseJsonSchema, paperSolveResponseSchema } from './schemas';
import type { PaperSolveItem } from './schemas';
import { screenOutput } from './guardrails';
import { questionWithoutChoices } from '../mcqChoices';

/** Hard cap so a malformed or huge upload cannot produce an unbounded answer set. */
export const MAX_ITEMS = 60;

export const REFUSAL_PAPER_ITEM =
  '[Answer withheld by the content guardrail — please review this question ' +
  'and add the answer manually.]';

/**
 * Normalize one raw model entry, or null if it is not a usable question.
 *
 * Exported for testing: the MCQ acceptance rule below decides whether a
 * published question carries an answer key, so it is worth pinning directly.
 */
export function normalizePaperItem(entry: unknown, fallbackIndex: number): PaperSolveItem | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const record = entry as Record<string, unknown>;

  const printed = String(record.question ?? '').trim();
  if (!printed) return null;

  const marksRaw = record.marks;
  const marksNumber = marksRaw === null || marksRaw === undefined ? null : Number(marksRaw);
  const marks = marksNumber !== null && Number.isFinite(marksNumber) ? marksNumber : null;

  // MCQ fields: accept only a well-formed pair — 2–6 non-empty option strings
  // plus an in-range integer index. Anything else degrades to descriptive, which
  // is safer than publishing a question whose "correct" option is wrong.
  let options: string[] | null = null;
  let correctOptionIdx: number | null = null;
  if (Array.isArray(record.options)) {
    const cleaned = record.options.map((o) => String(o).trim()).filter(Boolean);
    const idx = record.correctOptionIdx;
    if (
      cleaned.length >= 2 &&
      cleaned.length <= 6 &&
      typeof idx === 'number' &&
      Number.isInteger(idx) &&
      idx >= 0 &&
      idx < cleaned.length
    ) {
      options = cleaned;
      correctOptionIdx = idx;
    }
  }

  // The reader often prints an MCQ's choices into its question as well as its
  // options; the question keeps only its own words (`questionWithoutChoices`).
  const question = options ? questionWithoutChoices(printed, options) : printed;

  const indexRaw = Number(record.index);
  return {
    index: Number.isInteger(indexRaw) && indexRaw > 0 ? indexRaw : fallbackIndex,
    question,
    answer: String(record.answer ?? '').trim(),
    marks,
    lightHint: String(record.lightHint ?? record.hint ?? '').trim(),
    strongHint: String(record.strongHint ?? '').trim(),
    explanation: String(record.explanation ?? '').trim(),
    concept: String(record.concept ?? '').trim(),
    options,
    correctOptionIdx,
    figures: figuresForRow(record.figures, options),
  };
}

/**
 * A row's figures as a model reported them: only real boxes on real pages —
 * a crop of nothing is worse than no picture, which the editor at least
 * points out — and a picture said to be a choice the row does not have is the
 * question's own. The reader's rule and the figure finder's, so one paper
 * cannot be cut two ways.
 */
export function figuresForRow(
  raw: unknown,
  options: readonly string[] | null | undefined,
): PaperFigureRef[] {
  return paperFigureRefs(raw).map(({ page, box, option }) =>
    option != null && options && option < options.length ? { page, box, option } : { page, box },
  );
}

export async function solvePaper({
  pdf,
  board,
  grade,
  deadline,
}: {
  pdf: AiMedia;
  board: Board;
  grade: Grade;
  /** The end of the paper's `PAPER_BUDGET_MS`, which tagging then spends the rest of. */
  deadline: number;
}): Promise<{ items: PaperSolveItem[] }> {
  const response = await generateJson({
    system: paperSystemPrompt(board, grade),
    user: paperHumanPrompt(),
    schema: paperSolveResponseSchema,
    jsonSchema: { name: 'paper_solve', schema: paperSolveResponseJsonSchema },
    maxOutputTokens: PAPER_MAX_OUTPUT_TOKENS,
    images: [pdf],
    // One attempt may take the whole budget; the deadline trims it to what is left.
    timeoutMs: PAPER_BUDGET_MS,
    deadline,
    surface: 'paper',
  });

  const items: PaperSolveItem[] = [];
  for (const [i, entry] of response.items.entries()) {
    const item = normalizePaperItem(entry, i + 1);
    if (!item) continue;

    // Layer 2, per item.
    if (
      screenOutput(
        `${item.question} ${item.answer} ${item.lightHint} ${item.strongHint} ${item.explanation}`,
        { surface: 'paper' },
      ).tripped
    ) {
      item.answer = REFUSAL_PAPER_ITEM;
      item.lightHint = '';
      item.strongHint = '';
      item.explanation = '';
    }

    items.push(item);
    if (items.length >= MAX_ITEMS) {
      logger.warn('Paper solve hit the MAX_ITEMS cap; truncating', { maxItems: MAX_ITEMS });
      break;
    }
  }

  return { items };
}
