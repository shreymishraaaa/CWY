import { describe, expect, it } from 'vitest';
import { formatMarkingScheme, parseMarkingScheme } from './markingScheme';

describe('parseMarkingScheme', () => {
  it('reads the seeded step-marking notation', () => {
    const steps = parseMarkingScheme(
      'M1: correct splitting of middle term (−6x + x). A1: correct factored form. A1: both roots correct.',
      3,
    );
    expect(steps).toEqual([
      { step: 'correct splitting of middle term (−6x + x)', marks: 1 },
      { step: 'correct factored form', marks: 1 },
      { step: 'both roots correct', marks: 1 },
    ]);
  });

  it('treats free text as one step worth the whole question', () => {
    expect(parseMarkingScheme('x = 4 because the product of roots is 8.', 2)).toEqual([
      { step: 'x = 4 because the product of roots is 8.', marks: 2 },
    ]);
  });

  it('is empty for a missing scheme', () => {
    expect(parseMarkingScheme(null, 4)).toEqual([]);
  });

  it('round-trips what the editor writes', () => {
    const steps = [
      { step: 'States the formula', marks: 1 },
      { step: 'Substitutes correctly', marks: 1.5 },
    ];
    expect(parseMarkingScheme(formatMarkingScheme(steps), 2.5)).toEqual(steps);
  });
});
