/**
 * Find the figures of a paper that has already been read.
 *
 * The paper reader reports each question's figures as it reads the PDF, and
 * the worker cuts them out. A paper read before the reader was asked for them
 * has questions and no figures, so its pictures could never be cut out — the
 * teacher saw "In the given figure…" with nothing beside it. This asks once,
 * for the whole paper: here is the PDF and here are its questions as they now
 * stand; where is each one's figure?
 *
 * The model is shown display text only — never the answer key — and is asked
 * for numbers, which the same rule as the reader's (`figuresForRow`) keeps or
 * drops. There is no Layer-1 screen for the same reason as the reader's: the
 * input that matters is opaque PDF bytes. The injection guard is in the prompt.
 */

import type { Board, Grade } from '@cwy/config';
import type { PaperFigureRef } from '@cwy/config/contracts';
import { generateJson, type AiMedia } from './providers/openrouter';
import { figureFindHumanPrompt, figureFindSystemPrompt } from './prompts';
import { figureFindJsonSchema, figureFindResponseSchema } from './schemas';
import { figuresForRow, MAX_ITEMS } from './paper';
import { clamp } from './textguard';

/** Enough of each question to find it on the page by; the PDF has the rest. */
const QUESTION_CHARS = 400;
const OPTION_CHARS = 80;
/** Numbers only: four corners, a page and an option per figure, for up to 60 questions. */
const FIGURE_FIND_MAX_OUTPUT_TOKENS = 8_192;
/** One read of the PDF, shorter than a full solve: nothing is answered. */
const FIGURE_FIND_TIMEOUT_MS = 180_000;

/** A paper row as the finder needs it: where it is, and its display text. */
export interface FigureFindRow {
  index: number;
  question: string;
  options?: string[] | null;
}

/**
 * Each listed row's figures, by its index. A row the model did not answer for
 * is absent; one it answered for with no figure maps to an empty list.
 */
export async function findPaperFigures(args: {
  pdf: AiMedia;
  board: Board;
  grade: Grade;
  rows: readonly FigureFindRow[];
  deadline: number;
}): Promise<Map<number, PaperFigureRef[]>> {
  const rows = args.rows.filter((row) => row.question.trim()).slice(0, MAX_ITEMS);
  if (rows.length === 0) return new Map();
  const response = await generateJson({
    system: figureFindSystemPrompt(args.board, args.grade),
    user: figureFindHumanPrompt(
      rows.map((row) => ({
        index: row.index,
        text: clamp(row.question, QUESTION_CHARS),
        options: (row.options ?? []).map((option) => clamp(option, OPTION_CHARS)),
      })),
    ),
    schema: figureFindResponseSchema,
    jsonSchema: { name: 'paper_figures', schema: figureFindJsonSchema },
    maxOutputTokens: FIGURE_FIND_MAX_OUTPUT_TOKENS,
    images: [args.pdf],
    timeoutMs: FIGURE_FIND_TIMEOUT_MS,
    deadline: args.deadline,
    surface: 'paper_figures',
  });

  const byIndex = new Map(rows.map((row) => [row.index, row]));
  const found = new Map<number, PaperFigureRef[]>();
  for (const item of response.items) {
    const row = byIndex.get(item.index);
    // An index the paper does not have is the model's slip, not a new question.
    if (!row || found.has(row.index)) continue;
    found.set(row.index, figuresForRow(item.figures, row.options));
  }
  return found;
}
