import { describe, expect, it } from 'vitest';
import type { ConceptOption } from '@cwy/config/contracts';
import {
  askFact,
  factsIn,
  questionsIn,
  readPlainly,
  toCandidates,
  varyQuestion,
} from './contentIngest';

const NOTES = `Real numbers — class notes
The HCF of two numbers is the largest number that divides both of them exactly.
Every composite number can be written as a product of primes in exactly one way.
Questions
1. Find the HCF of 96 and 404.
Is the square root of 2 a rational number?`;

const NUMBER_SYSTEMS = { unitId: 'u_numbers', unitName: 'Number Systems' };
const ALGEBRA = { unitId: 'u_algebra', unitName: 'Algebra' };

const CONCEPTS: ConceptOption[] = [
  {
    subtopicId: 'st1',
    name: 'HCF and LCM',
    chapterId: 'c1',
    chapterName: 'Real numbers',
    ...NUMBER_SYSTEMS,
  },
  {
    subtopicId: 'st2',
    name: 'Fundamental theorem of arithmetic',
    chapterId: 'c1',
    chapterName: 'Real numbers',
    ...NUMBER_SYSTEMS,
  },
  {
    subtopicId: 'st3',
    name: 'Irrational numbers',
    chapterId: 'c1',
    chapterName: 'Real numbers',
    ...NUMBER_SYSTEMS,
  },
  {
    subtopicId: 'st4',
    name: 'Zeroes of a polynomial',
    chapterId: 'c2',
    chapterName: 'Polynomials',
    ...ALGEBRA,
  },
];

describe('reading pasted material', () => {
  it('finds the questions it already asks — numbered, or ending in a question mark', () => {
    expect(questionsIn(NOTES)).toEqual([
      'Find the HCF of 96 and 404.',
      'Is the square root of 2 a rational number?',
    ]);
  });

  it('takes the sentences that state something as the facts, and keeps headings out', () => {
    const facts = factsIn(NOTES);
    expect(facts).toHaveLength(2);
    expect(facts[0]).toMatch(/^The HCF of two numbers/);
  });

  it('asks a fact back, with the sentence as the answer', () => {
    const asked = askFact(
      'The HCF of two numbers is the largest number that divides both exactly.',
    );
    expect(asked.question).toBe('What is the HCF of two numbers?');
    expect(asked.answer).toMatch(/^The HCF/);
  });

  it('makes a similar question by moving every number, deterministically', () => {
    const once = varyQuestion('Find the HCF of 96 and 404.', 'seed');
    expect(once).not.toBe('Find the HCF of 96 and 404.');
    expect(varyQuestion('Find the HCF of 96 and 404.', 'seed')).toBe(once);
    expect(varyQuestion('Explain rational numbers.', 's')).toMatch(/^With a different example/);
  });
});

describe('the three things to make', () => {
  it('SAME hands back the questions as written, SIMILAR changes each one', () => {
    expect(readPlainly(NOTES, 'SAME').map((r) => r.question)).toEqual(questionsIn(NOTES));
    const similar = readPlainly(NOTES, 'SIMILAR');
    expect(similar[0]!.source).toBe('Find the HCF of 96 and 404.');
    expect(similar[0]!.question).not.toBe(similar[0]!.source);
  });

  it('FROM_CONTENT writes new questions, answered by the material', () => {
    const read = readPlainly(NOTES, 'FROM_CONTENT');
    expect(read[0]!.answer).toBe(read[0]!.source);
  });

  it('tags each candidate against the real sub-topics, inside the named topic', () => {
    const rows = toCandidates(readPlainly(NOTES, 'SAME'), {
      mode: 'SAME',
      count: 5,
      concepts: CONCEPTS,
      chapterId: 'c1',
    });
    expect(rows.map((r) => r.item.subtopicId)).toEqual(['st1', 'st3']);
    expect(rows.map((r) => r.item.index)).toEqual([1, 2]);
    // Keys are distinct, so ticking one never ticks another.
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });

  it('never returns more than asked for', () => {
    expect(
      toCandidates(readPlainly(NOTES, 'SAME'), { mode: 'SAME', count: 1, concepts: CONCEPTS }),
    ).toHaveLength(1);
  });
});
