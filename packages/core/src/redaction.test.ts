/**
 * Redaction is a security boundary, so it gets its own tests even though the old
 * repo had none for it. A regression here leaks an exam's answer key.
 */

import { describe, expect, it } from 'vitest';
import { ASSIST_FIELDS, stripQuestionAnswerFields, stripQuestionForExam } from './redaction';

const question = {
  id: 'q1',
  subtopicId: 's1',
  board: 'CBSE',
  grade: 'TEN',
  type: 'MCQ',
  allocatedSeconds: 60,
  maxMarks: 1,
  prompt: 'The HCF of 96 and 404 is:',
  options: ['2', '4', '6', '8'],
  correctOptionIdx: 1,
  correctAnswer: '4 — since 96 = 2^5·3 and 404 = 2^2·101.',
  tipsText: 'Prime-factorise both numbers.',
  strongHintText: 'Write both prime decompositions and select their common factors.',
  theoryRef: 'Fundamental Theorem of Arithmetic',
  videoRef: 'https://example.test/v',
  scaffoldSetRef: 'set-1',
  workedExamples: [{ step: 'Step 1', explanation: '…' }],
  markingScheme: 'One mark for the correct factorisation.',
  commonErrors: [{ description: 'Sign error', weight: 1 }],
};

describe('stripQuestionAnswerFields', () => {
  it('removes both answer-key fields', () => {
    const safe = stripQuestionAnswerFields({ ...question });
    expect(safe).not.toHaveProperty('correctOptionIdx');
    expect(safe).not.toHaveProperty('correctAnswer');
  });

  it('keeps options, because they are display text by design', () => {
    expect(stripQuestionAnswerFields({ ...question }).options).toEqual(['2', '4', '6', '8']);
  });

  it('mirrors prompt onto text for the client contract', () => {
    expect(stripQuestionAnswerFields({ ...question }).text).toBe('The HCF of 96 and 404 is:');
  });

  it('keeps learning-support fields, which non-exam consumers need', () => {
    const safe = stripQuestionAnswerFields({ ...question }) as Record<string, unknown>;
    expect(safe.tipsText).toBeDefined();
    expect(safe.markingScheme).toBeDefined();
  });

  it('does not mutate its input', () => {
    const input = { ...question };
    stripQuestionAnswerFields(input);
    expect(input.correctOptionIdx).toBe(1);
  });
});

describe('stripQuestionForExam', () => {
  it('removes the answer key', () => {
    const safe = stripQuestionForExam({ ...question });
    expect(safe).not.toHaveProperty('correctOptionIdx');
    expect(safe).not.toHaveProperty('correctAnswer');
  });

  it('removes every assist field', () => {
    const safe = stripQuestionForExam({ ...question }) as Record<string, unknown>;
    for (const field of ASSIST_FIELDS) {
      expect(safe, `${field} must not ship with an exam question`).not.toHaveProperty(field);
    }
  });

  it('keeps what the exam UI actually needs to render', () => {
    const safe = stripQuestionForExam({ ...question }) as Record<string, unknown>;
    expect(safe.id).toBe('q1');
    expect(safe.text).toBe('The HCF of 96 and 404 is:');
    expect(safe.options).toEqual(['2', '4', '6', '8']);
    expect(safe.allocatedSeconds).toBe(60);
    expect(safe.maxMarks).toBe(1);
  });

  // How to answer, not what: the word limit and the reading window are what the
  // exam card and the reading gate render, so they must survive the strip.
  it('keeps the teacher’s display settings — word limit and reading window', () => {
    const safe = stripQuestionForExam({
      ...question,
      wordLimit: 40,
      answerUnlockSeconds: 20,
    }) as Record<string, unknown>;
    expect(safe.wordLimit).toBe(40);
    expect(safe.answerUnlockSeconds).toBe(20);
  });

  it('covers all assist fields', () => {
    expect(ASSIST_FIELDS).toHaveLength(8);
  });
});
