import { describe, expect, it } from 'vitest';
import type { TeacherPaperSummaryDTO } from '@/types';
import { pendingPapers, unstartedPapers } from './teacherPapers';

const paper = (
  id: string,
  createdAt: string,
  status: 'in_progress' | 'submitted' | null,
): TeacherPaperSummaryDTO => ({
  id,
  title: `Paper ${id}`,
  mode: 'EXAM',
  totalMarks: 20,
  totalSeconds: 1800,
  questionCount: 10,
  createdAt,
  subjectName: 'Mathematics',
  attempt: status ? { studentPaperId: `sp-${id}`, status } : null,
});

const papers = [
  paper('old-new', '2026-11-01T10:00:00Z', null),
  paper('started', '2026-11-20T10:00:00Z', 'in_progress'),
  paper('done', '2026-11-25T10:00:00Z', 'submitted'),
  paper('newest', '2026-12-01T10:00:00Z', null),
];

describe('papers from teachers', () => {
  it('are pending until submitted, started or not, newest first', () => {
    expect(pendingPapers(papers).map((p) => p.id)).toEqual(['newest', 'started', 'old-new']);
  });

  it('are new only until started', () => {
    expect(unstartedPapers(papers).map((p) => p.id)).toEqual(['newest', 'old-new']);
  });
});
