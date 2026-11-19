/**
 * Paper item normalization, ported from `chains/paper.py`'s post-processing.
 *
 * This is the highest-consequence deterministic logic in the AI port: an item
 * accepted as MCQ gets a `correctOptionIdx` that becomes a published question's
 * answer key. The rule is that options are accepted ONLY as a well-formed pair
 * (2–6 non-empty strings plus an in-range integer index); anything else degrades
 * to a descriptive question, which is safer than publishing a wrong key.
 */

import { describe, expect, it } from 'vitest';
import { MAX_ITEMS, normalizePaperItem } from './paper';

const base = {
  index: 1,
  question: 'Solve x^2 - 5x + 6 = 0.',
  answer: 'x = 2 or x = 3',
  lightHint: 'Think about factor pairs.',
  strongHint: 'Split the middle term, then factor by grouping.',
  concept: 'Quadratic Factorisation',
};

describe('normalizePaperItem', () => {
  it('rejects non-objects', () => {
    expect(normalizePaperItem('nope', 1)).toBeNull();
    expect(normalizePaperItem(null, 1)).toBeNull();
    expect(normalizePaperItem(42, 1)).toBeNull();
  });

  it('rejects an entry with no question text', () => {
    expect(normalizePaperItem({ ...base, question: '   ' }, 1)).toBeNull();
    expect(normalizePaperItem({ ...base, question: undefined }, 1)).toBeNull();
  });

  it('keeps a descriptive question', () => {
    const item = normalizePaperItem(base, 1);
    expect(item).toMatchObject({
      index: 1,
      question: base.question,
      answer: base.answer,
      lightHint: base.lightHint,
      strongHint: base.strongHint,
      concept: base.concept,
      options: null,
      correctOptionIdx: null,
    });
  });

  // An upload arrives in the editor with its explanation already written; a
  // row the model left without one stays blank rather than failing the paper.
  it('carries the worked explanation, trimmed, and defaults it to blank', () => {
    const explanation = [
      'Factorising a quadratic.',
      '1. Split — x^2 - 2x - 3x + 6',
      '2. Factor — (x - 2)(x - 3)',
    ].join('\n');
    expect(normalizePaperItem({ ...base, explanation: `  ${explanation}  ` }, 1)?.explanation).toBe(
      explanation,
    );
    expect(normalizePaperItem(base, 1)?.explanation).toBe('');
  });

  it('falls back to the positional index when index is missing or invalid', () => {
    expect(normalizePaperItem({ ...base, index: undefined }, 7)?.index).toBe(7);
    expect(normalizePaperItem({ ...base, index: 'four' }, 7)?.index).toBe(7);
    expect(normalizePaperItem({ ...base, index: 0 }, 7)?.index).toBe(7);
  });

  it('coerces marks and nulls anything unparseable', () => {
    expect(normalizePaperItem({ ...base, marks: 3 }, 1)?.marks).toBe(3);
    expect(normalizePaperItem({ ...base, marks: '2' }, 1)?.marks).toBe(2);
    expect(normalizePaperItem({ ...base, marks: null }, 1)?.marks).toBeNull();
    expect(normalizePaperItem({ ...base, marks: undefined }, 1)?.marks).toBeNull();
    expect(normalizePaperItem({ ...base, marks: 'three' }, 1)?.marks).toBeNull();
  });

  describe('MCQ acceptance', () => {
    it('accepts a well-formed pair', () => {
      const item = normalizePaperItem(
        { ...base, options: ['2 and 3', '-2 and -3', '1 and 6'], correctOptionIdx: 0 },
        1,
      );
      expect(item?.options).toEqual(['2 and 3', '-2 and -3', '1 and 6']);
      expect(item?.correctOptionIdx).toBe(0);
    });

    it('accepts the boundary sizes of 2 and 6 options', () => {
      const two = normalizePaperItem({ ...base, options: ['a', 'b'], correctOptionIdx: 1 }, 1);
      expect(two?.options).toHaveLength(2);
      const six = normalizePaperItem(
        { ...base, options: ['a', 'b', 'c', 'd', 'e', 'f'], correctOptionIdx: 5 },
        1,
      );
      expect(six?.options).toHaveLength(6);
    });

    it('degrades to descriptive when there are too few or too many options', () => {
      expect(
        normalizePaperItem({ ...base, options: ['a'], correctOptionIdx: 0 }, 1)?.options,
      ).toBeNull();
      expect(
        normalizePaperItem(
          { ...base, options: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], correctOptionIdx: 0 },
          1,
        )?.options,
      ).toBeNull();
    });

    it('degrades when the index is out of range', () => {
      expect(
        normalizePaperItem({ ...base, options: ['a', 'b'], correctOptionIdx: 2 }, 1)?.options,
      ).toBeNull();
      expect(
        normalizePaperItem({ ...base, options: ['a', 'b'], correctOptionIdx: -1 }, 1)?.options,
      ).toBeNull();
    });

    it('degrades when the index is missing or not an integer', () => {
      expect(normalizePaperItem({ ...base, options: ['a', 'b'] }, 1)?.options).toBeNull();
      expect(
        normalizePaperItem({ ...base, options: ['a', 'b'], correctOptionIdx: '1' }, 1)?.options,
      ).toBeNull();
      expect(
        normalizePaperItem({ ...base, options: ['a', 'b'], correctOptionIdx: 1.5 }, 1)?.options,
      ).toBeNull();
    });

    it('drops blank options before counting, and re-checks the index against the cleaned list', () => {
      // Three raw entries, one blank → two usable options, so index 2 is now
      // out of range and the whole pair must be rejected.
      const item = normalizePaperItem(
        { ...base, options: ['a', '   ', 'c'], correctOptionIdx: 2 },
        1,
      );
      expect(item?.options).toBeNull();
      expect(item?.correctOptionIdx).toBeNull();

      const ok = normalizePaperItem({ ...base, options: ['a', '  ', 'c'], correctOptionIdx: 1 }, 1);
      expect(ok?.options).toEqual(['a', 'c']);
      expect(ok?.correctOptionIdx).toBe(1);
    });

    it('degrades when options is not an array', () => {
      expect(
        normalizePaperItem({ ...base, options: 'a, b, c', correctOptionIdx: 0 }, 1)?.options,
      ).toBeNull();
    });

    // As a CBSE sample paper came back: the choices in both places. The
    // editor and every student's paper showed them twice.
    it('takes the choices off the question when they are printed in it too', () => {
      const item = normalizePaperItem(
        {
          ...base,
          question:
            'The middle term of the A.P.: 10, 7, 4, …, – 62 is:\n(A) – 26 (B) – 29 (C) – 32 (D) – 35',
          options: ['– 26', '– 29', '– 32', '– 35'],
          correctOptionIdx: 2,
        },
        1,
      );
      expect(item?.question).toBe('The middle term of the A.P.: 10, 7, 4, …, – 62 is:');
      expect(item?.options).toEqual(['– 26', '– 29', '– 32', '– 35']);
      expect(item?.correctOptionIdx).toBe(2);
    });

    it('leaves the question of a row that degraded to descriptive as it was printed', () => {
      const question = 'Which divides both? (A) 13 (B) 26';
      expect(
        normalizePaperItem({ ...base, question, options: ['13', '26'], correctOptionIdx: 5 }, 1)
          ?.question,
      ).toBe(question);
    });
  });

  describe('figures', () => {
    it('keeps real boxes, and an option figure only on an MCQ with that option', () => {
      const item = normalizePaperItem(
        {
          ...base,
          options: ['Figure (a)', 'Figure (b)'],
          correctOptionIdx: 0,
          figures: [
            { page: 1, box: [100, 100, 300, 500], option: null },
            { page: 1, box: [320, 100, 450, 300], option: 1 },
            { page: 1, box: [320, 400, 450, 600], option: 4 },
            { page: 1, box: [600, 600, 100, 100], option: null },
          ],
        },
        1,
      );
      expect(item?.figures).toEqual([
        { page: 1, box: [100, 100, 300, 500] },
        { page: 1, box: [320, 100, 450, 300], option: 1 },
        { page: 1, box: [320, 400, 450, 600] },
      ]);
    });

    it('reads a descriptive row’s option figures as the question’s, and none as none', () => {
      expect(
        normalizePaperItem({ ...base, figures: [{ page: 2, box: [0, 0, 500, 500], option: 0 }] }, 1)
          ?.figures,
      ).toEqual([{ page: 2, box: [0, 0, 500, 500] }]);
      expect(normalizePaperItem(base, 1)?.figures).toEqual([]);
    });
  });

  it('keeps the output cap from the Python chain', () => {
    expect(MAX_ITEMS).toBe(60);
  });
});

describe('OpenRouter paper output contract', () => {
  it('requires MCQ fields instead of allowing a partial extraction to omit them', async () => {
    const { paperSolveResponseJsonSchema } = await import('./schemas');
    const item = paperSolveResponseJsonSchema.properties.items.items;
    expect(item.required).toEqual(expect.arrayContaining(['options', 'correctOptionIdx', 'marks']));
    expect(item.additionalProperties).toBe(false);
  });

  it('still represents descriptive questions with explicit null MCQ fields', async () => {
    const { paperSolveResponseJsonSchema, paperSolveItemSchema } = await import('./schemas');
    const properties = paperSolveResponseJsonSchema.properties.items.items.properties;
    expect(properties.options.type).toContain('null');
    expect(properties.correctOptionIdx.type).toContain('null');
    const parsed = paperSolveItemSchema.parse({ ...base, options: null, correctOptionIdx: null });
    expect(normalizePaperItem(parsed, 1)).toMatchObject({ options: null, correctOptionIdx: null });
  });
});
