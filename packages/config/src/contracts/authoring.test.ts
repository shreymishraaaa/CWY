import { describe, expect, it } from 'vitest';
import {
  blankTeamParts,
  defaultAllocatedSeconds,
  paperCodeFor,
  paperSeconds,
  similarQuestionProblem,
  wordCount,
  wordLimitFor,
  videoSearchFor,
  youTubeEmbedUrl,
  youTubeSearchQuery,
} from './authoring';

describe('time and length', () => {
  it('defaults the time with the publish rule — a minute an MCQ, 90 s a mark, capped', () => {
    expect(defaultAllocatedSeconds('MCQ', 4)).toBe(60);
    expect(defaultAllocatedSeconds('SHORT_DESC', 2)).toBe(180);
    expect(defaultAllocatedSeconds('LONG_DESC', 20)).toBe(600);
    expect(defaultAllocatedSeconds('SHORT_DESC', 0.5)).toBe(60);
  });

  it("counts a paper as the sum of its questions' own times, and nothing else", () => {
    const items = [
      { type: 'MCQ' as const, marks: 1, allocatedSeconds: null },
      { type: 'SHORT_DESC' as const, marks: 2, allocatedSeconds: 120 },
    ];
    expect(paperSeconds(items)).toBe(60 + 120);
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
        lightHint: '',
        strongHint: 'a retired second hint does not count',
        explanation: 'x',
        answer: 'y',
        markingScheme: [],
        mistakes: ['  '],
      }),
    ).toEqual(['T', 'A', 'M']);
  });

  it('counts the one hint as the whole of T', () => {
    expect(blankTeamParts({ lightHint: 'a', strongHint: '' })).not.toContain('T');
  });
});

describe('video', () => {
  it('embeds one video and declines a search', () => {
    expect(youTubeEmbedUrl('https://youtu.be/dQw4w9WgXcQ')).toBe(
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
    );
    expect(youTubeEmbedUrl('https://www.youtube.com/results?search_query=hcf')).toBeNull();
  });

  it('reads back the query of a search link, and nothing else', () => {
    const ref = videoSearchFor('CBSE', 'Class 10', 'Mathematics', 'Real Numbers', "Euclid's lemma");
    expect(youTubeSearchQuery(ref)).toBe("CBSE Class 10 Mathematics Real Numbers Euclid's lemma");
    expect(youTubeSearchQuery('https://youtu.be/dQw4w9WgXcQ')).toBeNull();
    expect(youTubeSearchQuery('https://evil.example/results?search_query=x')).toBeNull();
    expect(youTubeSearchQuery('https://notyoutube.com/results?search_query=x')).toBeNull();
    expect(youTubeSearchQuery('https://m.youtube.com/results?search_query=hcf')).toBe('hcf');
    expect(youTubeSearchQuery('not a url')).toBeNull();
    expect(youTubeSearchQuery('https://www.youtube.com/results?search_query=%20')).toBeNull();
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

describe('similarQuestionProblem — the one rule for a similar question', () => {
  const mcqRow = {
    type: 'MCQ' as const,
    question: 'The HCF of 96 and 404 is:',
    options: ['2', '4', '6', '8'],
  };
  const writtenRow = {
    type: 'SHORT_DESC' as const,
    question: 'Define a rational number.',
    options: null,
  };
  const goodMcq = {
    question: 'The HCF of 135 and 225 is:',
    answer: '45',
    options: ['5', '15', '45', '75'],
    correctOptionIdx: 2,
  };

  it('accepts a well-formed similar MCQ and a written one', () => {
    expect(similarQuestionProblem(mcqRow, goodMcq)).toBeNull();
    expect(
      similarQuestionProblem(writtenRow, {
        question: 'Define an irrational number.',
        answer: 'A number that cannot be written as p/q.',
      }),
    ).toBeNull();
  });

  it('refuses text that repeats the row, whatever the case or spacing', () => {
    expect(
      similarQuestionProblem(mcqRow, { ...goodMcq, question: '  the HCF of 96 and  404 is: ' }),
    ).toBe('repeats the original question');
  });

  it('refuses an MCQ with the row’s own option set, in any order', () => {
    expect(similarQuestionProblem(mcqRow, { ...goodMcq, options: ['8', '6', '4', '2.'] })).toBe(
      'reuses the original options',
    );
  });

  it('refuses an MCQ without a usable key', () => {
    expect(similarQuestionProblem(mcqRow, { ...goodMcq, correctOptionIdx: null })).toBe(
      'needs a correct choice',
    );
    expect(similarQuestionProblem(mcqRow, { ...goodMcq, correctOptionIdx: 9 })).toBe(
      'needs a correct choice',
    );
    expect(similarQuestionProblem(mcqRow, { ...goodMcq, options: ['45'] })).toBe(
      'needs two to six options',
    );
  });

  it('reads the key against the choices as written, blanks included', () => {
    expect(
      similarQuestionProblem(mcqRow, {
        ...goodMcq,
        options: ['', '5', '15', '45'],
        correctOptionIdx: 3,
      }),
    ).toBeNull();
    expect(
      similarQuestionProblem(mcqRow, {
        ...goodMcq,
        options: ['5', '', '15', '45'],
        correctOptionIdx: 1,
      }),
    ).toBe('needs a correct choice');
  });

  it('refuses a written one with options, or with no answer', () => {
    expect(
      similarQuestionProblem(writtenRow, {
        question: 'Define an integer.',
        answer: 'x',
        options: ['a', 'b'],
      }),
    ).toBe('has options, but the question is written-answer');
    expect(
      similarQuestionProblem(writtenRow, { question: 'Define an integer.', answer: ' ' }),
    ).toBe('has no answer');
  });

  it('refuses one with no text', () => {
    expect(similarQuestionProblem(mcqRow, { ...goodMcq, question: '' })).toBe(
      'has no question text',
    );
  });
});
