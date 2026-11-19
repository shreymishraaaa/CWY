import { describe, expect, it } from 'vitest';
import { choicesApart, questionWithoutChoices } from './mcqChoices';

// The rows below are as the paper reader returned them for a CBSE Class 10
// sample paper: the choices in `options`, and again at the end of `question`.

describe('questionWithoutChoices', () => {
  it('takes the choices off the end of the question', () => {
    expect(
      questionWithoutChoices(
        'The greatest number which divides both 134 and 188, leaving remainders 4 and 6 respectively, is:\n(A) 13 (B) 26 (C) 39 (D) 65',
        ['13', '26', '39', '65'],
      ),
    ).toBe(
      'The greatest number which divides both 134 and 188, leaving remainders 4 and 6 respectively, is:',
    );
  });

  it('reads the choices however they are labelled and laid out', () => {
    const stem = 'The middle term of the A.P.: 10, 7, 4, …, – 62 is:';
    const options = ['– 26', '– 29', '– 32', '– 35'];
    for (const printed of [
      '(A) – 26 (B) – 29 (C) – 32 (D) – 35',
      '(a) – 26\n(b) – 29\n(c) – 32\n(d) – 35',
      'A) – 26  B) – 29  C) – 32  D) – 35',
      'A. – 26; B. – 29; C. – 32; D. – 35.',
      '(i) – 26 (ii) – 29 (iii) – 32 (iv) – 35',
      '1) – 26, 2) – 29, 3) – 32, 4) – 35',
    ]) {
      expect(questionWithoutChoices(`${stem}\n${printed}`, options)).toBe(stem);
    }
  });

  it('matches choices printed with other spacing, dashes or symbols', () => {
    expect(
      questionWithoutChoices(
        'If tan (A + B) = √3 and tan (A – B) = 1/√3, then A and B are:\n(A) 60°, 30° (B) 60°, 45° (C) 45°, 15° (D) 60°,15°',
        ['60°, 30°', '60°, 45°', '45°, 15°', '60°, 15°'],
      ),
    ).toBe('If tan (A + B) = √3 and tan (A – B) = 1/√3, then A and B are:');
    expect(
      questionWithoutChoices(
        'One of the zeroes of f(x) is: (A) q / p (B) r / p (C) −r/p (D) -q/p',
        ['q/p', 'r/p', '–r/p', '–q/p'],
      ),
    ).toBe('One of the zeroes of f(x) is:');
  });

  it('keeps an Assertion–Reason question and takes off only its choices', () => {
    const stem =
      'Assertion (A): If three vertices of a parallelogram taken in order are (–1, –6), (2, –5) and (7, 2), then its fourth vertex is (4,1).\nReason (R): Diagonals of a parallelogram bisect each other.';
    const options = [
      'Both Assertion (A) and Reason (R) are true and Reason (R) is the correct explanation of Assertion (A).',
      'Both Assertion (A) and Reason (R) are true but Reason (R) is not the correct explanation of Assertion (A).',
      'Assertion (A) is true but Reason (R) is false.',
      'Assertion (A) is false but Reason (R) is true.',
    ];
    const printed = options.map((o, k) => `(${'ABCD'[k]}) ${o}`).join('\n');
    expect(questionWithoutChoices(`${stem}\n${printed}`, options)).toBe(stem);
  });

  it('keeps statements that are part of the question', () => {
    const question =
      'One of the lines was x – y = 6.\nWhich of the following could have been the other line?\nI: 3x – 3y = 18\nII: 2x – 3y = 13\nIII: 2x – 3y = 16';
    expect(questionWithoutChoices(question, ['I only', 'II only', 'I and II', 'II and III'])).toBe(
      question,
    );
  });

  it('takes off choices that are themselves labelled statements', () => {
    expect(
      questionWithoutChoices(
        'Which statements are true?\n(i) 2 is prime.\n(ii) 9 is prime.\n(A) (i) only (B) (ii) only (C) both (D) neither',
        ['(i) only', '(ii) only', 'both', 'neither'],
      ),
    ).toBe('Which statements are true?\n(i) 2 is prime.\n(ii) 9 is prime.');
  });

  it('leaves a question alone when its choices are not at the end', () => {
    const options = ['13', '26', '39', '65'];
    for (const question of [
      'The greatest number which divides both 134 and 188 is:',
      '(A) 13 (B) 26 (C) 39 (D) 65 — which of these divides both 134 and 188?',
      'Which divides both? (A) 13 (B) 26 (C) 39', // one choice missing
      'Which divides both? (A) 13 (B) 39 (C) 26 (D) 65', // not in order
      'Which divides both? (A) 12 (B) 26 (C) 39 (D) 65', // not these options
    ]) {
      expect(questionWithoutChoices(question, options)).toBe(question);
    }
  });

  it('never leaves a question empty', () => {
    expect(questionWithoutChoices('(A) 13 (B) 26 (C) 39 (D) 65', ['13', '26', '39', '65'])).toBe(
      '(A) 13 (B) 26 (C) 39 (D) 65',
    );
  });

  it('does not read a decimal as a label', () => {
    const question = 'Find x.\n1.5 2.5 3.5 4.5';
    expect(questionWithoutChoices(question, ['5', '5', '5', '5'])).toBe(question);
  });

  it('needs two to six real options', () => {
    const question = 'Pick one: (A) 1 (B) 2';
    expect(questionWithoutChoices(question, ['1'])).toBe(question);
    expect(questionWithoutChoices(question, ['1', ''])).toBe(question);
    expect(questionWithoutChoices(question, ['1', '2', '3', '4', '5', '6', '7'])).toBe(question);
  });
});

describe('choicesApart', () => {
  it('cleans an MCQ row and leaves the rest of it as it was', () => {
    const row = {
      index: 4,
      question: 'Its roots are:\n(A) 0, 1 (B) – 1, 1 (C) 0, – 1 (D) – 1, 2',
      options: ['0, 1', '– 1, 1', '0, – 1', '– 1, 2'],
      correctOptionIdx: 2,
      answer: '0, – 1',
    };
    expect(choicesApart(row)).toEqual({ ...row, question: 'Its roots are:' });
  });

  it('returns a row that needs nothing as the same object', () => {
    const descriptive = { question: 'Prove that √2 is irrational. (a) Assume… (b) Then…' };
    expect(choicesApart(descriptive)).toBe(descriptive);
    const clean = { question: 'Its roots are:', options: ['0, 1', '– 1, 1'] };
    expect(choicesApart(clean)).toBe(clean);
  });
});
