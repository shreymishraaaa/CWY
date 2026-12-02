import { describe, expect, it, vi } from 'vitest';

vi.mock('@cwy/db', () => ({ prisma: {}, visibleTo: vi.fn() }));
vi.mock('@cwy/core', () => ({ figureMediaFor: vi.fn() }));
import { triesFromAttempts } from './tutorContext';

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
  ...overrides,
});

const paper = { id: 'q', prompt: 'Solve x² − 5x + 6 = 0.', options: ['1, 6', '2, 3', '-2, -3'] };
const similar = { id: 'sim', prompt: 'Solve x² − 7x + 12 = 0.', options: ['3, 4', '2, 6'] };

describe('the tries a tutor is told about', () => {
  it('names a choice by its letter and words, from the question that try showed', () => {
    const tries = triesFromAttempts(
      'q',
      [
        attempt({
          attemptIndex: 2,
          servedQuestionId: 'sim',
          submittedAnswer: '1',
          aiHint: 'Look at the sum.',
        }),
        attempt({ attemptIndex: 1, submittedAnswer: '0' }),
      ],
      [paper, similar],
    );
    expect(tries.map((t) => t.attemptIndex)).toEqual([1, 2]);
    expect(tries[0]).toMatchObject({ answer: 'A. 1, 6', result: 'not right', marks: null });
    expect(tries[0]).not.toHaveProperty('shownQuestion');
    expect(tries[1]).toMatchObject({
      answer: 'B. 2, 6',
      shownQuestion: 'Solve x² − 7x + 12 = 0.',
      shownOptions: ['3, 4', '2, 6'],
      hint: 'Look at the sum.',
    });
  });

  it('reads a scan by its transcript, with its marks, and a teacher’s marks over the AI’s', () => {
    const [scan, marked, waiting] = triesFromAttempts(
      'q',
      [
        attempt({ answerMethod: 'SCAN', scanTranscript: 'x = 2 or 3', partialMarks: 1.5 }),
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
      [paper],
    );
    expect(scan).toMatchObject({ answer: 'x = 2 or 3', method: 'SCAN', marks: 1.5 });
    expect(marked).toMatchObject({ result: 'right', marks: 2 });
    expect(waiting).toMatchObject({ result: 'waiting for a teacher' });
  });
});
