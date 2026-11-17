/**
 * What may share a similar-question group. Pure — `similarityMismatch` is the
 * one definition `linkSimilarQuestions` enforces at publish.
 */
import { describe, expect, it } from 'vitest';
import { similarityMismatch, type SimilarityFields } from './variants';

const paperQuestion: SimilarityFields = {
  subtopicId: 'st_quadratics',
  type: 'MCQ',
  difficulty: null,
  maxMarks: 1,
  allocatedSeconds: 60,
  board: 'CBSE',
  grade: 'TEN',
  visibility: 'TENANT',
  ownerTenantId: 't_school',
};

describe('similarityMismatch', () => {
  it('lets a question group with one that differs only in content', () => {
    expect(similarityMismatch(paperQuestion, { ...paperQuestion })).toBeNull();
  });

  it.each([
    ['subtopicId', 'st_polynomials'],
    ['type', 'SHORT_DESC'],
    ['difficulty', 'EASY'],
    ['maxMarks', 2],
    ['allocatedSeconds', 90],
    ['board', 'ICSE'],
    ['grade', 'TWELVE'],
  ] as const)('refuses a different %s', (key, value) => {
    expect(similarityMismatch(paperQuestion, { ...paperQuestion, [key]: value })).toBe(key);
  });

  it('never groups one school’s question with another school’s, or with CWY’s', () => {
    expect(similarityMismatch(paperQuestion, { ...paperQuestion, ownerTenantId: 't_other' })).toBe(
      'ownerTenantId',
    );
    expect(
      similarityMismatch(paperQuestion, {
        ...paperQuestion,
        visibility: 'GLOBAL',
        ownerTenantId: null,
      }),
    ).toBe('visibility');
  });
});
