export interface MarkingStep {
  step: string;
  marks: number;
}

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

export function formatMarkingScheme(steps: MarkingStep[]): string {
  return steps
    .filter((s) => s.step.trim())
    .map((s) => `A${s.marks}: ${s.step.trim().replace(/[.;]\s*$/, '')}.`)
    .join(' ');
}
