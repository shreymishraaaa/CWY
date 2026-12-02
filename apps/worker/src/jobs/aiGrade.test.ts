import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import type { AiGradeJobData } from '@cwy/config/contracts';

const mocks = vi.hoisted(() => ({
  db: {
    studentPaper: { findUnique: vi.fn() },
    question: { findUnique: vi.fn() },
    attempt: { findUnique: vi.fn(), update: vi.fn() },
    questionResult: { findUnique: vi.fn() },
  },
  grade: vi.fn(),
  finalize: vi.fn(),
  publish: vi.fn(),
  read: vi.fn(),
  figures: vi.fn(),
}));
vi.mock('@cwy/db', () => ({ prisma: mocks.db }));
vi.mock('@cwy/config', () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock('@cwy/core/ai', () => ({ gradeAnswer: mocks.grade, mimeForKey: () => 'image/png' }));
vi.mock('@cwy/core', () => ({
  figureMediaFor: mocks.figures,
  finalizeAttempt: mocks.finalize,
  questionAskedAgain: vi.fn(() => false),
  servedQuestionIdFor: vi.fn(async () => null),
  supportAfterAttempt: vi.fn(() => null),
  supportPayloadFor: vi.fn(() => null),
}));
vi.mock('@cwy/utilities', () => ({ getObjectBytes: mocks.read, publishExamEvent: mocks.publish }));
import { processAiGrade } from './aiGrade';

const job = {
  id: 'grade-1',
  data: {
    tenantId: 'school-a',
    studentPaperId: 'sitting',
    questionId: 'question',
    attemptIndex: 1,
    answerMethod: 'SCAN',
    submittedAnswer: null,
    s3Key: 'scan.png',
  },
} as Job<AiGradeJobData>;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.db.studentPaper.findUnique.mockResolvedValue({
    id: 'sitting',
    tenantId: 'school-a',
    studentId: 'student',
  });
  mocks.db.question.findUnique.mockResolvedValue({
    id: 'question',
    prompt: 'Solve 2x = 8.',
    board: 'CBSE',
    grade: 'TEN',
    allocatedSeconds: 60,
    maxMarks: 2,
    images: [],
  });
  mocks.db.attempt.findUnique.mockResolvedValue({
    id: 'attempt',
    isCorrect: null,
    reviewReason: null,
    secondsTaken: 10,
    answerMethod: 'SCAN',
  });
  mocks.db.attempt.update.mockImplementation(async ({ data }) => ({
    id: 'attempt',
    answerMethod: 'SCAN',
    secondsTaken: 10,
    ...data,
  }));
  mocks.read.mockResolvedValue(Buffer.from('scan'));
  mocks.grade.mockResolvedValue({
    isCorrect: null,
    manualReview: true,
    confidence: 0.9,
    scanConfidence: 0.3,
    errorFlags: ['low_scan_confidence'],
    hint: '',
    partialMarks: 0,
    transcript: '2x = 8\nx = [illegible]',
  });
});

describe('answers flagged for teacher review', () => {
  it('persists the original attempt as ungraded and publishes the review without creating a bucket', async () => {
    expect(await processAiGrade(job)).toMatchObject({
      manualReview: true,
      isCorrect: null,
      scanConfidence: 0.3,
      reviewReason: 'low_scan_confidence',
    });
    expect(mocks.db.attempt.update).toHaveBeenCalledWith({
      where: { id: 'attempt' },
      data: {
        reviewReason: 'low_scan_confidence',
        scanConfidence: 0.3,
        scanTranscript: '2x = 8\nx = [illegible]',
        isCorrect: null,
        partialMarks: null,
        aiHint: null,
      },
    });
    expect(mocks.grade).toHaveBeenCalledWith(
      expect.objectContaining({ questionText: 'Solve 2x = 8.', maxMarks: 2 }),
    );
    expect(mocks.finalize).not.toHaveBeenCalled();
    expect(mocks.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'answer-review',
        payload: expect.objectContaining({ reviewReason: 'low_scan_confidence', isCorrect: null }),
      }),
    );
  });

  it('replays a persisted review without another model call or grade', async () => {
    mocks.db.attempt.findUnique.mockResolvedValue({
      reviewReason: 'low_scan_confidence',
      scanConfidence: 0.3,
      isCorrect: null,
    });
    expect(await processAiGrade(job)).toMatchObject({ manualReview: true, scanConfidence: 0.3 });
    expect(mocks.grade).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });

  it('rejects a cross-tenant job before reading the image or invoking AI', async () => {
    await expect(
      processAiGrade({ ...job, data: { ...job.data, tenantId: 'school-b' } } as typeof job),
    ).rejects.toThrow('Tenant mismatch');
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.grade).not.toHaveBeenCalled();
  });

  it('replays a human-resolved flag as a result instead of flagging it again', async () => {
    mocks.db.attempt.findUnique.mockResolvedValue({
      reviewReason: 'low_scan_confidence',
      isCorrect: false,
      gradedBy: 'human',
    });
    mocks.db.questionResult.findUnique.mockResolvedValue({
      finalBin: 'PINK',
      earnedMarks: 0,
      attemptsUsed: 1,
      overTime: false,
      scaffoldActive: true,
    });
    expect(await processAiGrade(job)).toMatchObject({ finalized: true, finalBin: 'PINK' });
    expect(mocks.grade).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });
});

describe('an answer scanned over several pages', () => {
  it('grades every page the attempt holds, in order, even from a job that carries one key', async () => {
    mocks.db.attempt.findUnique.mockResolvedValue({
      id: 'attempt',
      isCorrect: null,
      reviewReason: null,
      secondsTaken: 10,
      answerMethod: 'SCAN',
      s3Key: 'page-1.png',
      scanKeys: ['page-1.png', 'page-2.png', 'page-3.png'],
    });
    await processAiGrade(job);
    expect(mocks.read.mock.calls.map(([key]) => key)).toEqual([
      'page-1.png',
      'page-2.png',
      'page-3.png',
    ]);
    expect(mocks.grade.mock.calls[0]![0].images).toHaveLength(3);
    expect(mocks.grade.mock.calls[0]![0].answerText).toContain('3 attached images');
  });

  it('falls back to the job’s key for an attempt from before pages', async () => {
    await processAiGrade(job);
    expect(mocks.read.mock.calls.map(([key]) => key)).toEqual(['scan.png']);
  });
});

describe('a question with a picture', () => {
  const figure = { data: Buffer.from('figure'), mimeType: 'image/png' };

  it('is graded with the picture the try showed, ahead of the answer', async () => {
    const images = [{ key: 'question-images/fig.png', width: 10, height: 10, alt: null }];
    mocks.db.question.findUnique.mockResolvedValue({
      id: 'question',
      prompt: 'In the figure, find x.',
      board: 'CBSE',
      grade: 'TEN',
      allocatedSeconds: 60,
      maxMarks: 2,
      images,
    });
    mocks.figures.mockResolvedValue({ figures: [figure] });
    await processAiGrade(job);
    expect(mocks.figures).toHaveBeenCalledWith(expect.objectContaining({ images, figures: [] }));
    const args = mocks.grade.mock.calls[0]![0];
    expect(args.questionImages).toEqual([figure]);
    // The answer's pages stay the answer's: the figure is never one of them.
    expect(args.images).toHaveLength(1);
  });

  it('fetches nothing for a question without one', async () => {
    await processAiGrade(job);
    expect(mocks.figures).not.toHaveBeenCalled();
    expect(mocks.grade.mock.calls[0]![0].questionImages).toEqual([]);
  });
});
