import type { TeacherPaperSummaryDTO } from '@/types';

function newestFirst(a: TeacherPaperSummaryDTO, b: TeacherPaperSummaryDTO): number {
  return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
}

export function unstartedPapers(
  papers: readonly TeacherPaperSummaryDTO[],
): TeacherPaperSummaryDTO[] {
  return papers.filter((paper) => !paper.attempt).sort(newestFirst);
}

export function pendingPapers(papers: readonly TeacherPaperSummaryDTO[]): TeacherPaperSummaryDTO[] {
  return papers.filter((paper) => paper.attempt?.status !== 'submitted').sort(newestFirst);
}
