import type { Board, Grade } from '@cwy/db';

/**
 * Board-aware topic labels for the topic-wise report.
 *
 * MVP: ICSE and CBSE name their syllabus differently (e.g. CBSE Grade 10 Maths
 * "chapters" vs ICSE "sections"). The maps below are the board-specific
 * canonical labels; raw topic names not in a map pass through unchanged.
 *
 * Order is not kept here any more. The report sorts by the curriculum's own
 * unit and topic order, which every board and grade has; this map covered four
 * board·grades, and was looked up by a label it had already rewritten.
 */

type SyllabusMap = Record<string, { label: string }>;

// Keyed by `${BOARD}_${GRADE}`. Illustrative seed entries for Maths Gr10.
const SYLLABUS: Record<string, SyllabusMap> = {
  CBSE_TEN: {
    'Real Numbers': { label: 'Ch 1 · Real Numbers' },
    Polynomials: { label: 'Ch 2 · Polynomials' },
    'Quadratic Equations': { label: 'Ch 4 · Quadratic Equations' },
    Trigonometry: { label: 'Ch 8 · Introduction to Trigonometry' },
    Statistics: { label: 'Ch 14 · Statistics' },
  },
  ICSE_TEN: {
    'Quadratic Equations': { label: 'Quadratic Equations in One Variable' },
    Trigonometry: { label: 'Trigonometrical Identities' },
    Statistics: { label: 'Measures of Central Tendency' },
  },
  CBSE_TWELVE: {
    Integration: { label: 'Ch 7 · Integrals' },
    Differentiation: { label: 'Ch 5 · Continuity & Differentiability' },
  },
  ICSE_TWELVE: {
    Integration: { label: 'Indefinite & Definite Integrals' },
  },
};

function mapFor(board: Board, grade: Grade): SyllabusMap {
  return SYLLABUS[`${board}_${grade}`] ?? {};
}

/** Board-correct display label for a topic. */
export function syllabusTopicLabel(board: Board, grade: Grade, rawName: string): string {
  return mapFor(board, grade)[rawName]?.label ?? rawName;
}
