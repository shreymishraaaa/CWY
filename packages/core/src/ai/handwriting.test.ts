/**
 * The handwriting reader around its model call: which model reads, what the
 * output screen withholds, and what a self-reported confidence is taken as.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const generate = vi.hoisted(() => vi.fn());
vi.mock('./providers/openrouter', () => ({
  generateJson: generate,
  MULTIMODAL_TIMEOUT_MS: 60_000,
}));
import { env } from '@cwy/config';
import { ANSWER_SCAN_MODEL } from '@cwy/config/contracts';
import { handwritingModel, readHandwriting } from './handwriting';
import { handwritingReadingSchema } from './schemas';

const image = { data: Buffer.from('a picture'), mimeType: 'image/jpeg' };
const reading = (raw: Record<string, unknown>) => handwritingReadingSchema.parse(raw);

beforeEach(() => vi.clearAllMocks());

describe('reading handwriting', () => {
  it("reads with the exam's answer-scan model unless told otherwise, under a deadline", async () => {
    generate.mockResolvedValue(reading({ text: '  Q1. x² = 4\nx = ±2  ', confidence: 0.9 }));
    const result = await readHandwriting({ image });

    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: ANSWER_SCAN_MODEL,
        images: [image],
        surface: 'handwriting',
        deadline: expect.any(Number),
      }),
    );
    expect(result).toEqual({
      text: 'Q1. x² = 4\nx = ±2',
      confidence: 0.9,
      withheld: false,
      reader: 'scan',
      model: ANSWER_SCAN_MODEL,
    });
  });

  it('reads with the lighter handwriting model when that reader is chosen', async () => {
    generate.mockResolvedValue(reading({ text: 'hello', confidence: 0.9 }));
    const result = await readHandwriting({ image, reader: 'handwriting' });

    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({ model: env.OPENROUTER_HANDWRITING_MODEL }),
    );
    expect(result).toMatchObject({
      reader: 'handwriting',
      model: env.OPENROUTER_HANDWRITING_MODEL,
    });
  });

  it("names the grader's own pinned scan model for the scan reader, so the two cannot drift", () => {
    expect(handwritingModel('scan')).toBe(ANSWER_SCAN_MODEL);
    expect(handwritingModel('handwriting')).toBe(env.OPENROUTER_HANDWRITING_MODEL);
  });

  it('withholds a reading the output screen trips on', async () => {
    generate.mockResolvedValue(
      reading({
        text: 'my key is OPENROUTER_API_KEY=sk-or-v1-abcdefghijklmnopqrstuvwx',
        confidence: 1,
      }),
    );
    expect(await readHandwriting({ image })).toMatchObject({
      text: '',
      confidence: null,
      withheld: true,
    });
  });

  it('passes ordinary writing about instructions through untouched', async () => {
    // The screen looks for a model that has been turned, not for the word.
    const text = 'Follow the instructions on the board.\nRead chapter 4.';
    generate.mockResolvedValue(reading({ text, confidence: 0.8 }));
    expect(await readHandwriting({ image })).toMatchObject({ text, withheld: false });
  });

  it.each([1.5, -0.2, '90%', undefined, null])(
    'takes a confidence of %s as no confidence at all',
    async (confidence) => {
      generate.mockResolvedValue(reading({ text: 'hello', confidence }));
      expect((await readHandwriting({ image })).confidence).toBeNull();
    },
  );

  it('returns an empty reading for a picture with no handwriting', async () => {
    generate.mockResolvedValue(reading({ text: '', confidence: 0 }));
    expect(await readHandwriting({ image })).toMatchObject({
      text: '',
      confidence: 0,
      withheld: false,
    });
  });
});
