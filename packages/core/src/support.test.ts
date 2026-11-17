/**
 * The one builder of a try's help. What it may reveal depends on whether the
 * next try asks the same question again — so these pin both sides.
 */
import { describe, expect, it } from 'vitest';
import { supportAfterAttempt } from './binAssignment';
import { supportPayloadFor } from './support';

const question = {
  tipsText: 'Find two numbers with product 6 and sum 5.',
  strongHintText: null,
  theoryRef: 'Factorisation of quadratics.',
  videoRef: 'factorise quadratics',
  workedExamples: [{ step: 'Factorise', explanation: '(x − 2)(x − 3) = 0' }],
};
const CONTENT = supportAfterAttempt('SIMILAR_QUESTIONS', 2, false);
const HINTS = supportAfterAttempt('SIMILAR_QUESTIONS', 1, false);

describe('supportPayloadFor', () => {
  it('keeps the worked solution back while the same question is asked again', () => {
    const payload = supportPayloadFor(question, CONTENT, true);
    expect(payload?.content).not.toHaveProperty('workedExamples');
    expect(payload?.content.theoryRef).toBe('Factorisation of quadratics.');
  });

  it('sends the worked solution once that question is done with', () => {
    const payload = supportPayloadFor(question, CONTENT, false);
    expect(payload?.content.workedExamples).toEqual(question.workedExamples);
  });

  it('gives a retried written answer its graded hint alone, as it always did', () => {
    expect(supportPayloadFor(question, CONTENT, true, 'Check the sign of c.')).toEqual({
      tier: 'CONTENT',
      content: { strongHintText: 'Check the sign of c.' },
    });
    expect(supportPayloadFor(question, HINTS, true, 'Look at the constant term.')).toEqual({
      tier: 'HINTS',
      content: { tipsText: 'Look at the constant term.' },
    });
  });

  it('puts the graded hint beside the rest once the question is done with', () => {
    const payload = supportPayloadFor(question, CONTENT, false, 'Check the sign of c.');
    expect(payload?.content).toMatchObject({
      strongHintText: 'Check the sign of c.',
      theoryRef: 'Factorisation of quadratics.',
      workedExamples: question.workedExamples,
    });
  });

  it('returns nothing when the try opens no help', () => {
    expect(supportPayloadFor(question, null, false)).toBeNull();
  });
});
