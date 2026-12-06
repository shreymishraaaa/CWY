import { describe, expect, it, vi } from 'vitest';

vi.mock('@cwy/db', () => ({ prisma: {}, visibleTo: vi.fn() }));
// The help rules are core's own (`supportAfterAttempt`, `supportPayloadFor`),
// read for real: the tutor must be told the help the exam actually showed.
vi.mock('@cwy/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cwy/core')>()),
  figureMediaFor: vi.fn(),
}));
import { TUTOR_AI_LIMITS } from '@cwy/config/contracts';
import { answerPageRefs, triesFromAttempts } from './tutorContext';

const attempt = (overrides: Record<string, unknown>) => ({
  studentPaperId: 'sitting',
  attemptIndex: 1,
  servedQuestionId: null,
  answerMethod: 'OPTION' as const,
  submittedAnswer: null,
  isCorrect: false,
  partialMarks: null,
  teacherMarks: null,
  scanTranscript: null,
  reviewReason: null,
  aiHint: null,
  s3Key: null,
  scanKeys: [],
  ...overrides,
});

const help = {
  tipsText: null,
  strongHintText: null,
  theoryRef: null,
  videos: [],
};
const paper = {
  ...help,
  id: 'q',
  type: 'MCQ',
  prompt: 'Solve x² − 5x + 6 = 0.',
  options: ['1, 6', '2, 3', '-2, -3'],
  tipsText: 'Which two numbers multiply to 6 and add to 5?',
  strongHintText: 'Split −5x into −2x and −3x.',
  theoryRef: 'A quadratic factorises as (x − a)(x − b).',
};
const similar = {
  ...help,
  id: 'sim',
  type: 'MCQ',
  prompt: 'Solve x² − 7x + 12 = 0.',
  options: ['3, 4', '2, 6'],
  tipsText: 'Find two numbers with product 12 and sum 7.',
  strongHintText: 'Try 3 and 4.',
  theoryRef: 'The roots are the numbers that make each factor zero.',
  videos: [{ id: 'abc', title: 'Factorising quadratics', channel: 'Maths' }],
};
const similarJourney = {
  journey: 'SIMILAR_QUESTIONS' as const,
  rungs: [{ attemptIndex: 2, servedQuestionId: 'sim' }],
};

describe('the tries a tutor is told about', () => {
  it('names a choice by its letter and words, from the question that try showed', () => {
    const tries = triesFromAttempts(
      'q',
      [
        attempt({ attemptIndex: 2, servedQuestionId: 'sim', submittedAnswer: '1' }),
        attempt({ attemptIndex: 1, submittedAnswer: '0' }),
      ],
      [paper, similar],
      similarJourney,
    );
    expect(tries.map((t) => t.attemptIndex)).toEqual([1, 2]);
    expect(tries[0]).toMatchObject({ answer: 'A. 1, 6', result: 'not right', marks: null });
    expect(tries[0]).not.toHaveProperty('shownQuestion');
    expect(tries[1]).toMatchObject({
      answer: 'B. 2, 6',
      shownQuestion: 'Solve x² − 7x + 12 = 0.',
      shownOptions: ['3, 4', '2, 6'],
    });
  });

  it('reads a scan by its transcript, with its marks, and a teacher’s marks over the AI’s', () => {
    const [scan, marked, waiting] = triesFromAttempts(
      'q',
      [
        attempt({
          answerMethod: 'SCAN',
          scanTranscript: 'x = 2 or 3',
          partialMarks: 1.5,
          scanKeys: ['scans/u/page-01.jpg', 'scans/u/page-02.jpg'],
        }),
        attempt({
          attemptIndex: 2,
          answerMethod: 'TYPED',
          submittedAnswer: 'x = 2',
          partialMarks: 1,
          teacherMarks: 2,
          isCorrect: true,
        }),
        attempt({
          attemptIndex: 3,
          answerMethod: 'TYPED',
          submittedAnswer: 'x = 3',
          isCorrect: null,
          reviewReason: 'low_scan_confidence',
        }),
      ],
      [{ ...paper, type: 'SHORT_ANSWER' }],
      { journey: 'SAME_QUESTION' },
    );
    expect(scan).toMatchObject({ answer: 'x = 2 or 3', method: 'SCAN', marks: 1.5, pages: 2 });
    expect(marked).toMatchObject({ result: 'right', marks: 2 });
    expect(marked).not.toHaveProperty('pages');
    expect(waiting).toMatchObject({ result: 'waiting for a teacher', help: null });
  });
});

describe('the help each try opened, as the exam showed it', () => {
  it('gives the hint after try 1, and the similar question’s fuller help after try 2', () => {
    const [first, second, third] = triesFromAttempts(
      'q',
      [
        attempt({ attemptIndex: 1, submittedAnswer: '0' }),
        attempt({ attemptIndex: 2, servedQuestionId: 'sim', submittedAnswer: '1' }),
        attempt({ attemptIndex: 3, servedQuestionId: 'sim', submittedAnswer: '1' }),
      ],
      [paper, similar],
      similarJourney,
    );
    // Try 1 showed the paper's question: its hint, and nothing stronger yet.
    expect(first!.help).toEqual({
      hint: 'Which two numbers multiply to 6 and add to 5?',
      strongHint: null,
      theory: null,
      videos: [],
    });
    // Try 2 showed the similar question: its own hint, stronger hint, theory and videos.
    expect(second!.help).toEqual({
      hint: 'Find two numbers with product 12 and sum 7.',
      strongHint: 'Try 3 and 4.',
      theory: 'The roots are the numbers that make each factor zero.',
      videos: ['Factorising quadratics'],
    });
    // The last try opens the scaffold, not a hint.
    expect(third!.help).toBeNull();
  });

  it('gives a written answer the marker’s own hint while its question is asked again', () => {
    const [first] = triesFromAttempts(
      'q',
      [
        attempt({
          answerMethod: 'TYPED',
          submittedAnswer: 'x = 1',
          aiHint: 'Check the sign of the middle term.',
        }),
        attempt({ attemptIndex: 2, answerMethod: 'TYPED', submittedAnswer: 'x = 2' }),
      ],
      [{ ...paper, type: 'SHORT_ANSWER' }],
      { journey: 'SAME_QUESTION' },
    );
    expect(first!.help).toEqual({
      hint: 'Check the sign of the middle term.',
      strongHint: null,
      theory: null,
      videos: [],
    });
  });

  it('opens none after a right try on the original ladder, a skip, or a try still being graded', () => {
    const tries = triesFromAttempts(
      'q',
      [
        attempt({ attemptIndex: 1, submittedAnswer: '1', isCorrect: true }),
        attempt({ attemptIndex: 2, answerMethod: 'SKIPPED' }),
        attempt({ attemptIndex: 3, answerMethod: 'TYPED', isCorrect: null }),
      ],
      [paper],
      { journey: 'SAME_QUESTION' },
    );
    expect(tries.map((t) => t.help)).toEqual([null, null, null]);
  });
});

describe('the pages worth fetching', () => {
  it('takes the latest try’s pages first, page by page, up to what a call carries', () => {
    const refs = answerPageRefs([
      attempt({ attemptIndex: 1, answerMethod: 'SCAN', s3Key: 'scans/u/old.jpg' }),
      attempt({ attemptIndex: 2, answerMethod: 'TYPED' }),
      attempt({
        attemptIndex: 3,
        answerMethod: 'SCAN',
        scanKeys: Array.from({ length: 10 }, (_, i) => `scans/u/page-${i + 1}.jpg`),
      }),
    ]);
    expect(refs).toHaveLength(TUTOR_AI_LIMITS.maxAnswerPhotos);
    expect(refs[0]).toEqual({
      attemptIndex: 3,
      page: 1,
      pages: 10,
      key: 'scans/u/page-1.jpg',
    });
    expect(refs.every((ref) => ref.attemptIndex === 3)).toBe(true);
  });

  it('reads a scan from before pages by its one key', () => {
    expect(answerPageRefs([attempt({ answerMethod: 'SCAN', s3Key: 'scans/u/only.jpg' })])).toEqual([
      { attemptIndex: 1, page: 1, pages: 1, key: 'scans/u/only.jpg' },
    ]);
  });
});
