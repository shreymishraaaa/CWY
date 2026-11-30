/**
 * `cwy.paperhelp/1` — the file an author downloads, edits and uploads. The
 * schema IS the format, so what it accepts and refuses is the contract.
 */
import { describe, expect, it } from 'vitest';
import {
  PAPER_HELP_FORMAT,
  paperHelpSchema,
  platformPaperCreateBody,
  platformPaperUploadBody,
} from './platformPapers';
import { describeTheoryNoteErrors } from './theory';

const file = (questions: Record<string, unknown>) => ({
  format: PAPER_HELP_FORMAT,
  paperId: 'pyq_cbse_ten_mathematics_2024',
  title: 'CBSE Class 10 Mathematics — 2024',
  questions,
});

describe('the paper help file', () => {
  it('accepts a downloaded file as it is, reference fields and all', () => {
    const parsed = paperHelpSchema.safeParse(
      file({
        q1: {
          number: 1,
          prompt: 'Three bells ring at intervals of $9$, $12$ and $15$ minutes…',
          tipsText: 'Events recurring together happen at the LCM.',
          strongHintText: '',
          theoryRef: 'LCM applications',
          videoRef: '',
          workedExamples: [{ step: 'Step 1', explanation: 'LCM(9,12,15)=180 min.' }],
          commonErrors: [{ description: 'Using HCF', weight: 1 }],
        },
      }),
    );
    expect(parsed.success).toBe(true);
  });

  it('takes a mistake as a bare string, as the seed writes one', () => {
    expect(paperHelpSchema.safeParse(file({ q1: { commonErrors: ['Using HCF'] } })).success).toBe(
      true,
    );
  });

  it('refuses an unknown key rather than silently ignoring a typo', () => {
    const parsed = paperHelpSchema.safeParse(file({ q1: { tipText: 'typo' } }));
    expect(parsed.success).toBe(false);
    expect(describeTheoryNoteErrors(parsed.error!).join('\n')).toContain('questions.q1');
  });

  it('refuses another format, a non-https video and an empty file', () => {
    expect(paperHelpSchema.safeParse({ ...file({ q1: {} }), format: 'cwy.theory/1' }).success).toBe(
      false,
    );
    const video = paperHelpSchema.safeParse(file({ q1: { videoRef: 'javascript:alert(1)' } }));
    expect(video.success).toBe(false);
    expect(describeTheoryNoteErrors(video.error!).join('\n')).toContain('https://');
    expect(paperHelpSchema.safeParse(file({})).success).toBe(false);
  });

  it('cannot carry an answer key — the format has no field for one', () => {
    expect(paperHelpSchema.safeParse(file({ q1: { correctOptionIdx: 2 } })).success).toBe(false);
    expect(paperHelpSchema.safeParse(file({ q1: { correctAnswer: '8' } })).success).toBe(false);
  });
});

describe('staging a past paper', () => {
  it('needs an exam year, and takes the cohort from the subject, not the body', () => {
    expect(platformPaperCreateBody.safeParse({ title: 'x', subjectId: 's' }).success).toBe(false);
    const parsed = platformPaperCreateBody.parse({
      title: 'x',
      subjectId: 's',
      examYear: 2026,
      board: 'ICSE',
    });
    expect(parsed).not.toHaveProperty('board');
    expect(parsed.kind).toBe('PAPER');
  });

  it('stages a question-bank set with no exam year, and never with one', () => {
    const bank = platformPaperCreateBody.safeParse({ title: 'x', subjectId: 's', kind: 'BANK' });
    expect(bank.success && bank.data.kind).toBe('BANK');
    expect(
      platformPaperCreateBody.safeParse({
        title: 'x',
        subjectId: 's',
        kind: 'BANK',
        examYear: 2026,
      }).success,
    ).toBe(false);
    expect(
      platformPaperUploadBody.safeParse({
        title: 'x',
        subjectId: 's',
        kind: 'BANK',
        s3Key: 'k',
        fileName: 'bank.pdf',
      }).success,
    ).toBe(true);
    // A paper read from a PDF still needs its year.
    expect(
      platformPaperUploadBody.safeParse({
        title: 'x',
        subjectId: 's',
        s3Key: 'k',
        fileName: 'p.pdf',
      }).success,
    ).toBe(false);
  });
});
