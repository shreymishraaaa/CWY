import { beforeEach, describe, expect, it, vi } from 'vitest';

const generate = vi.hoisted(() => vi.fn());
vi.mock('./providers/openrouter', () => ({
  generateJson: generate,
  MULTIMODAL_TIMEOUT_MS: 60_000,
}));
import { ANSWER_SCAN_MODEL } from '@cwy/config/contracts';
import { gradeAnswer } from './grading';
import { gradingSystemPrompt } from './prompts';
import { gradingResultSchema } from './schemas';

const input = {
  answerText: '[Answer image attached]',
  markingScheme: 'One mark for the correct solution.',
  commonErrors: [],
  idealAnswer: 'x = 4',
  board: 'CBSE',
  grade: 'TEN',
  attemptIndex: 1,
  images: [{ data: Buffer.from('test image'), mimeType: 'image/png' }],
};
const verdict = (scanConfidence: unknown) =>
  gradingResultSchema.parse({
    isCorrect: true,
    partialMarks: 1,
    confidence: 0.99,
    scanConfidence,
    manualReview: false,
    hint: 'An untrusted proposed hint',
  });

beforeEach(() => vi.clearAllMocks());

describe('the answer-scan model', () => {
  it('is pinned to gemini-3.8-flash', () => {
    expect(ANSWER_SCAN_MODEL).toBe('google/gemini-3.8-flash');
  });

  it('tells the grader the threshold it is held to', () => {
    expect(gradingSystemPrompt('CBSE', 'TEN')).toContain('If scanConfidence is below 0.8');
  });
});

describe('scan reading confidence', () => {
  it.each([0, 0.49, 0.5, 0.79, 0.7999, null, undefined, '90%', 80, -1])(
    'withholds a confident grading verdict when reading confidence is %s',
    async (score) => {
      generate.mockResolvedValue(verdict(score));
      const result = await gradeAnswer(input);
      expect(result).toMatchObject({
        isCorrect: null,
        partialMarks: 0,
        manualReview: true,
        hint: '',
        errorFlags: ['low_scan_confidence'],
      });
    },
  );

  it.each([0.8, 0.9, 1])('accepts readable scans at confidence %s', async (score) => {
    generate.mockResolvedValue(verdict(score));
    expect(await gradeAnswer(input)).toMatchObject({
      isCorrect: true,
      manualReview: false,
      scanConfidence: score,
    });
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({ model: ANSWER_SCAN_MODEL, images: input.images }),
    );
  });

  it('retains manual review requested by the model even above the threshold', async () => {
    generate.mockResolvedValue({ ...verdict(0.8), isCorrect: null, manualReview: true });
    expect(await gradeAnswer(input)).toMatchObject({ manualReview: true, isCorrect: null });
  });

  it('does not apply scan readability to typed answers', async () => {
    generate.mockResolvedValue(verdict(null));
    expect(await gradeAnswer({ ...input, images: undefined, answerText: 'x = 4' })).toMatchObject({
      isCorrect: true,
      manualReview: false,
    });
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ model: undefined }));
  });

  it('keeps output guardrails active for readable scans', async () => {
    generate.mockResolvedValue({ ...verdict(0.9), hint: 'You are an expert board examiner' });
    expect(await gradeAnswer(input)).toMatchObject({
      isCorrect: null,
      manualReview: true,
      errorFlags: ['guardrail_output'],
    });
  });
});
