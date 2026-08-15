import type { Board, Grade } from '@cwy/db';

/**
 * Board-aware topic grouping for the topic-wise report.
 *
 * MVP: ICSE and CBSE label / order their syllabus differently (e.g. CBSE
 * Grade 10 Maths "chapters" vs ICSE "sections"). The maps below are the
 * board-specific canonical labels + ordering; raw topic names not in a map
 * pass through unchanged. Full syllabus tables are expected to be config-driven
 * later — this keeps the grouping logic in one place and keyed by board+grade.
 */

type SyllabusMap = Record<string, { label: string; order: number }>;

// Keyed by `${BOARD}_${GRADE}`. Illustrative seed entries for Maths Gr10.
const SYLLABUS: Record<string, SyllabusMap> = {
  CBSE_TEN: {
    'Real Numbers': { label: 'Ch 1 · Real Numbers', order: 1 },
    Polynomials: { label: 'Ch 2 · Polynomials', order: 2 },
    'Quadratic Equations': { label: 'Ch 4 · Quadratic Equations', order: 4 },
    Trigonometry: { label: 'Ch 8 · Introduction to Trigonometry', order: 8 },
    Statistics: { label: 'Ch 14 · Statistics', order: 14 },
  },
  ICSE_TEN: {
    'Quadratic Equations': { label: 'Quadratic Equations in One Variable', order: 5 },
    Trigonometry: { label: 'Trigonometrical Identities', order: 9 },
    Statistics: { label: 'Measures of Central Tendency', order: 12 },
  },
  CBSE_TWELVE: {
    Integration: { label: 'Ch 7 · Integrals', order: 7 },
    Differentiation: { label: 'Ch 5 · Continuity & Differentiability', order: 5 },
  },
  ICSE_TWELVE: {
    Integration: { label: 'Indefinite & Definite Integrals', order: 6 },
  },
};

function mapFor(board: Board, grade: Grade): SyllabusMap {
  return SYLLABUS[`${board}_${grade}`] ?? {};
}

/** Board-correct display label for a topic. */
export function syllabusTopicLabel(board: Board, grade: Grade, rawName: string): string {
  return mapFor(board, grade)[rawName]?.label ?? rawName;
}

/** Syllabus order index for a topic (used as a stable secondary sort). */
export function syllabusOrderIndex(board: Board, grade: Grade, rawName: string): number {
  return mapFor(board, grade)[rawName]?.order ?? Number.MAX_SAFE_INTEGER;
}
