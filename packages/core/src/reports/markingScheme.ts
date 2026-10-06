/**
 * The marking scheme's one text format, read and written.
 *
 * `Question.markingScheme` is a String column, and the seeded bank already
 * writes it in the step-marking notation board examiners use:
 *
 *   "M1: correct formula for RD interest. A1: correct substitution n=36. A1: …"
 *
 * — a letter for what the mark is for (M method, A accuracy, B independent),
 * the marks it carries, then the step. A teacher's scheme from the paper
 * editor is stored in the same notation, so the class report can say which
 * step a class lost marks on whichever bank a question came from.
 *
 * A scheme that does not follow the notation (a free-text model answer, which
 * is what an uploaded paper's AI solve leaves) parses to ONE step worth the
 * whole question. That is honest: there is no finer split to report.
 */

export interface MarkingStep {
  step: string;
  marks: number;
}

/** A step code at the start of the text or after a sentence end. */
const STEP = /(?:^|(?<=[.;\n]\s*))\s*([MAB])(\d+(?:\.\d+)?)\s*:\s*/g;

export function parseMarkingScheme(
  text: string | null | undefined,
  maxMarks: number,
): MarkingStep[] {
  const source = (text ?? '').trim();
  if (!source) return [];

  const heads = [...source.matchAll(STEP)];
  if (heads.length === 0) return [{ step: source, marks: maxMarks }];

  return heads.map((head, i) => {
    const start = head.index! + head[0].length;
    const end = heads[i + 1]?.index ?? source.length;
    return {
      step: source
        .slice(start, end)
        .trim()
        .replace(/[.;]\s*$/, ''),
      marks: Number(head[2]),
    };
  });
}

/**
 * Write steps back in the notation. Every step is written as an accuracy mark
 * unless it already says otherwise — the editor has no M/A/B distinction, and
 * inventing one would print a method mark nobody chose.
 */
export function formatMarkingScheme(steps: MarkingStep[]): string {
  return steps
    .filter((s) => s.step.trim())
    .map((s) => `A${s.marks}: ${s.step.trim().replace(/[.;]\s*$/, '')}.`)
    .join(' ');
}
