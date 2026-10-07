/**
 * The third-attempt video must never hand the student an option: they still
 * have an attempt left. The deterministic check behind that, without a model.
 */
import { describe, expect, it } from 'vitest';
import { quotesAnOption } from './videoHint';

const OPTIONS = ['12', 'x = 2', 'It holds only for positive integers', '$\\frac{1}{2}$'];

describe('does a video hint quote an option?', () => {
  it('catches a long option quoted anywhere, whatever the case or punctuation', () => {
    expect(quotesAnOption('Remember: it holds ONLY for positive integers.', OPTIONS)).toBe(true);
  });

  it('catches a short option only as a whole token run', () => {
    expect(quotesAnOption('The HCF here is 12', OPTIONS)).toBe(true);
    expect(quotesAnOption('so x = 2 works', OPTIONS)).toBe(true);
    // "12" inside "120", or "2" inside "Class 12", is not a quote of "12" / "x = 2".
    expect(quotesAnOption('Euclid lemma with 120 and 45', OPTIONS)).toBe(false);
  });

  it('folds LaTeX, so a formula option is caught as written in prose', () => {
    expect(quotesAnOption('the answer is \\frac{1}{2}', OPTIONS)).toBe(true);
  });

  it('passes a search that names only the concept', () => {
    expect(quotesAnOption('Euclid division lemma explained with remainders', OPTIONS)).toBe(false);
  });
});
