/**
 * The third-attempt theory note must never hand the student an option: they
 * still have a try left. The deterministic check behind that, without a model.
 */
import { describe, expect, it } from 'vitest';
import { withoutOptionQuotes } from './theoryHint';

const OPTIONS = ['12', 'x = 2', 'It holds only for positive integers'];

describe('a theory note with the options taken out', () => {
  it('keeps a note that teaches only the idea', () => {
    const note = {
      title: 'Euclid’s division lemma',
      explanation: 'Any integer a can be written as bq + r. The remainder is smaller than b.',
      keyPoints: ['Write a = bq + r', 'Check 0 ≤ r < b'],
    };
    expect(withoutOptionQuotes(note, OPTIONS)).toEqual(note);
  });

  it('drops only the sentence and the point that quote an option', () => {
    const note = withoutOptionQuotes(
      {
        title: 'Euclid’s division lemma',
        explanation:
          'Divide the larger by the smaller. So the HCF is 12. Repeat with the remainder.',
        keyPoints: ['Repeat until the remainder is 0', 'The answer is x = 2'],
      },
      OPTIONS,
    );
    expect(note).toEqual({
      title: 'Euclid’s division lemma',
      explanation: 'Divide the larger by the smaller. Repeat with the remainder.',
      keyPoints: ['Repeat until the remainder is 0'],
    });
  });

  it('discards the whole note when the title quotes an option', () => {
    expect(
      withoutOptionQuotes(
        { title: 'Why it holds only for positive integers', explanation: 'A rule.', keyPoints: [] },
        OPTIONS,
      ),
    ).toBeNull();
  });

  it('discards the note when no sentence of the explanation survives', () => {
    expect(
      withoutOptionQuotes(
        { title: 'HCF', explanation: 'The HCF here is 12.', keyPoints: ['Use the lemma'] },
        OPTIONS,
      ),
    ).toBeNull();
  });

  it('keeps at most three points', () => {
    const note = withoutOptionQuotes(
      { title: 'HCF', explanation: 'Use the lemma.', keyPoints: ['a', 'b', 'c', 'd'] },
      OPTIONS,
    );
    expect(note?.keyPoints).toEqual(['a', 'b', 'c']);
  });
});
