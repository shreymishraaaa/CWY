import type { Board, Grade } from '@cwy/db';

type SyllabusMap = Record<string, { label: string }>;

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

export function syllabusTopicLabel(board: Board, grade: Grade, rawName: string): string {
  return mapFor(board, grade)[rawName]?.label ?? rawName;
}
