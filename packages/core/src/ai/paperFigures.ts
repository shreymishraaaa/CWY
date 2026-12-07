import type { Board, Grade } from '@cwy/config';
import type { PaperFigureRef } from '@cwy/config/contracts';
import { generateJson, type AiMedia } from './providers/openrouter';
import { figureFindHumanPrompt, figureFindSystemPrompt } from './prompts';
import { figureFindJsonSchema, figureFindResponseSchema } from './schemas';
import { figuresForRow, MAX_ITEMS } from './paper';
import { clamp } from './textguard';

const QUESTION_CHARS = 400;
const OPTION_CHARS = 80;
const FIGURE_FIND_MAX_OUTPUT_TOKENS = 8_192;
const FIGURE_FIND_TIMEOUT_MS = 180_000;

export interface FigureFindRow {
  index: number;
  question: string;
  options?: string[] | null;
}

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
    if (!row || found.has(row.index)) continue;
    found.set(row.index, figuresForRow(item.figures, row.options));
  }
  return found;
}
