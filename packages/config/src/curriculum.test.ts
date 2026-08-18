/**
 * The key builders are load-bearing in a way that fails silently: a key that is
 * wrong by one character does not throw, it simply matches nothing, and the
 * symptom is content that never appears under a chapter. These tests pin the
 * exact strings.
 */
import { describe, expect, it } from 'vitest';
import {
  classroomCode,
  classroomName,
  conceptKey,
  conceptKeyFromKey,
  curriculumKey,
  curriculumSlug,
  isValidCurriculumSlug,
} from './curriculum';

const path = {
  board: 'CBSE',
  grade: 'TEN',
  yearSlug: '2026-27',
  subject: 'mathematics',
  unit: 'algebra',
  chapter: 'quadratic-equations',
  subtopic: 'nature-of-roots',
} as const;

describe('curriculum keys', () => {
  it('builds the full year-specific path', () => {
    expect(curriculumKey(path)).toBe(
      'cbse.2026-27.10.mathematics.algebra.quadratic-equations.nature-of-roots',
    );
  });

  it('omits the year from a concept key', () => {
    expect(conceptKey(path)).toBe(
      'cbse.10.mathematics.algebra.quadratic-equations.nature-of-roots',
    );
  });

  it('derives the same concept key from a full key', () => {
    expect(conceptKeyFromKey(curriculumKey(path))).toBe(conceptKey(path));
  });

  it('addresses a node at any depth with the same shape', () => {
    expect(
      curriculumKey({ ...path, unit: undefined, chapter: undefined, subtopic: undefined }),
    ).toBe('cbse.2026-27.10.mathematics');
  });

  it('stops at a gap rather than closing it', () => {
    // A chapter with no unit is a caller bug. Producing 'cbse…mathematics.quadratic-equations'
    // would tag content against a node that does not exist.
    expect(curriculumKey({ ...path, unit: undefined })).toBe('cbse.2026-27.10.mathematics');
  });

  it('carries the year across two years of the same concept', () => {
    const next = curriculumKey({ ...path, yearSlug: '2027-28' });
    expect(next).not.toBe(curriculumKey(path));
    expect(conceptKeyFromKey(next)).toBe(conceptKeyFromKey(curriculumKey(path)));
  });
});

describe('curriculumSlug', () => {
  it('collapses punctuation and case', () => {
    expect(curriculumSlug('Pair of Linear Equations in Two Variables')).toBe(
      'pair-of-linear-equations-in-two-variables',
    );
    expect(curriculumSlug('Goods and Services Tax (GST)')).toBe('goods-and-services-tax-gst');
  });

  it('spells out an ampersand so it does not vanish', () => {
    // 'Statistics & Probability' and 'Statistics and Probability' are the same
    // unit written two ways, and must produce one slug.
    expect(curriculumSlug('Statistics & Probability')).toBe(
      curriculumSlug('Statistics and Probability'),
    );
  });

  it('produces only valid segments', () => {
    for (const name of ["Bayes' Theorem", 'Three  Dimensional   Geometry', '  Circles  ']) {
      expect(isValidCurriculumSlug(curriculumSlug(name))).toBe(true);
    }
  });

  it('rejects a segment containing the separator', () => {
    expect(isValidCurriculumSlug('algebra.linear')).toBe(false);
  });
});

describe('classroom code', () => {
  it('carries the board, because a workspace can run two', () => {
    expect(classroomCode('CBSE', 'TEN', 'A')).toBe('cbse-grade-10_a');
    expect(classroomCode('ICSE', 'TEN', 'A')).toBe('icse-grade-10_a');
  });

  it('drops the section where there is none', () => {
    expect(classroomCode('CBSE', 'TWELVE')).toBe('cbse-grade-12');
    expect(classroomName('CBSE', 'TWELVE')).toBe('CBSE Grade 12');
  });

  it('normalizes a section the way an admin would type it', () => {
    expect(classroomCode('CBSE', 'TEN', ' b ')).toBe('cbse-grade-10_b');
  });
});
