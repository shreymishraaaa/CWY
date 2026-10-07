import { describe, expect, it } from 'vitest';
import {
  blankTeamParts,
  defaultAllocatedSeconds,
  paperCodeFor,
  paperSeconds,
  readingSeconds,
  wordCount,
  wordLimitFor,
  youTubeEmbedUrl,
} from './authoring';

describe('time and length', () => {
  it('defaults the time with the publish rule — a minute an MCQ, 90 s a mark, capped', () => {
    expect(defaultAllocatedSeconds('MCQ', 4)).toBe(60);
    expect(defaultAllocatedSeconds('SHORT_DESC', 2)).toBe(180);
    expect(defaultAllocatedSeconds('LONG_DESC', 20)).toBe(600);
    expect(defaultAllocatedSeconds('SHORT_DESC', 0.5)).toBe(60);
  });

  it('counts a paper as its questions plus their reading windows', () => {
    const items = [
      { type: 'MCQ' as const, marks: 1, allocatedSeconds: null, answerUnlockSeconds: 30 },
      { type: 'SHORT_DESC' as const, marks: 2, allocatedSeconds: 120, answerUnlockSeconds: 20 },
    ];
    // An MCQ never has a reading window, whatever the row says.
    expect(readingSeconds(items[0]!)).toBe(0);
    expect(paperSeconds(items)).toBe(60 + 120 + 20);
  });

  it('counts a formula as one word, however long its LaTeX', () => {
    expect(wordCount('The roots are $x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}$ here')).toBe(5);
  });

  it('gives a written answer its type default, and an MCQ no limit', () => {
    expect(wordLimitFor({ type: 'SHORT_DESC' })).toBe(40);
    expect(wordLimitFor({ type: 'LONG_DESC', wordLimit: 200 })).toBe(200);
    expect(wordLimitFor({ type: 'MCQ', wordLimit: 50 })).toBeNull();
  });
});

describe('TEAM', () => {
  it('says which parts are still blank', () => {
    expect(
      blankTeamParts({
        lightHint: 'a',
        strongHint: '',
        explanation: 'x',
        answer: 'y',
        markingScheme: [],
        mistakes: ['  '],
      }),
    ).toEqual(['T', 'A', 'M']);
  });
});

describe('video', () => {
  it('embeds one video and declines a search', () => {
    expect(youTubeEmbedUrl('https://youtu.be/dQw4w9WgXcQ')).toBe(
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
    );
    expect(youTubeEmbedUrl('https://www.youtube.com/results?search_query=hcf')).toBeNull();
  });
});

describe('the paper code', () => {
  it('is six digits and a pure function of the id', () => {
    const code = paperCodeFor('paper_abc123');
    expect(code).toMatch(/^\d{6}$/);
    expect(paperCodeFor('paper_abc123')).toBe(code);
    expect(paperCodeFor('paper_abc124')).not.toBe(code);
  });
});
