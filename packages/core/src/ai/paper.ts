/**
 * Teacher custom-paper solver.
 *
 * A teacher uploads a question paper (PDF); the worker extracts its text and
 * sends it here. This does two jobs in one model pass:
 *
 *   1. Extract every distinct question from the raw paper text.
 *   2. Produce a correct, concise model answer for each, at the right syllabus
 *      level, plus a hint that never reveals the answer and a concept label used
 *      to group questions into subtopics at publish time.
 *
 * Like the doubt solver, the teacher explicitly asked for the answers, so they
 * are provided in full.
 *
 * Two failure philosophies differ here from the other surfaces, both deliberate:
 *
 * - A Layer-1 trip **rejects outright** rather than degrading. A paper carrying
 *   injection text is not something to silently half-solve.
 * - A Layer-2 trip is applied **per item**, so one poisoned question cannot
 *   discard a 60-question paper; the teacher gets a placeholder on that item only
 *   and fills it in by hand.
 */

import { logger, type Board, type Grade } from '@cwy/config';
import { PAPER_MAX_OUTPUT_TOKENS, generateJson } from './providers/gemini';
import { paperHumanPrompt, paperSystemPrompt } from './prompts';
import { paperSolveResponseJsonSchema, paperSolveResponseSchema } from './schemas';
import type { PaperSolveItem } from './schemas';
import { screenInput, screenOutput } from './guardrails';
import { INPUT_LIMITS, clamp } from './textguard';

/** Hard cap so a malformed or huge upload cannot produce an unbounded answer set. */
export const MAX_ITEMS = 60;

export const REFUSAL_PAPER_ITEM =
  '[Answer withheld by the content guardrail — please review this question ' +
  'and add the answer manually.]';

/** Thrown when the paper text reads as instructions to the model. */
export class PaperInjectionRejected extends Error {
  constructor() {
    super(
      'This paper contains text that looks like instructions to the AI rather than exam ' +
        "questions, so it wasn't solved. Please check the PDF and re-upload.",
    );
    this.name = 'PaperInjectionRejected';
  }
}

/**
 * Normalize one raw model entry, or null if it is not a usable question.
 *
 * Exported for testing: the MCQ acceptance rule below decides whether a
 * published question carries an answer key, so it is worth pinning directly.
 */
export function normalizePaperItem(entry: unknown, fallbackIndex: number): PaperSolveItem | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const record = entry as Record<string, unknown>;

  const question = String(record.question ?? '').trim();
  if (!question) return null;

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

  const indexRaw = Number(record.index);
  return {
    index: Number.isInteger(indexRaw) && indexRaw > 0 ? indexRaw : fallbackIndex,
    question,
    answer: String(record.answer ?? '').trim(),
    marks,
    hint: String(record.hint ?? '').trim(),
    concept: String(record.concept ?? '').trim(),
    options,
    correctOptionIdx,
  };
}

export async function solvePaper({
  rawText,
  board,
  grade,
}: {
  rawText: string;
  board: Board;
  grade: Grade;
}): Promise<{ items: PaperSolveItem[] }> {
  const trimmed = (rawText ?? '').trim();
  if (!trimmed) return { items: [] };

  // Clamp before the prompt: MAX_ITEMS bounds only the OUTPUT count, so without
  // this a many-page PDF becomes one giant billed prompt.
  const text = clamp(trimmed, INPUT_LIMITS.paper, { surface: 'paper' });

  // Layer 1. A teacher's PDF is semi-trusted — it can be any file they were
  // sent — so it is screened like any other user input.
  if (screenInput(text, { surface: 'paper' }).tripped) {
    throw new PaperInjectionRejected();
  }

  const response = await generateJson({
    system: paperSystemPrompt(board, grade),
    user: paperHumanPrompt(text),
    schema: paperSolveResponseSchema,
    responseJsonSchema: paperSolveResponseJsonSchema,
    temperature: 0,
    maxOutputTokens: PAPER_MAX_OUTPUT_TOKENS,
    surface: 'paper',
  });

  const items: PaperSolveItem[] = [];
  for (const [i, entry] of response.items.entries()) {
    const item = normalizePaperItem(entry, i + 1);
    if (!item) continue;

    // Layer 2, per item.
    if (screenOutput(`${item.question} ${item.answer} ${item.hint}`, { surface: 'paper' }).tripped) {
      item.answer = REFUSAL_PAPER_ITEM;
      item.hint = '';
    }

    items.push(item);
    if (items.length >= MAX_ITEMS) {
      logger.warn('Paper solve hit the MAX_ITEMS cap; truncating', { maxItems: MAX_ITEMS });
      break;
    }
  }

  return { items };
}
