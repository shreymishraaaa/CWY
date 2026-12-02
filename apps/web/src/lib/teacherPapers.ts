/**
 * Which of the papers a student's teachers set are new, and which are still to
 * finish. Read by `useAssignedPapers`, behind the bell, the banner on Today and
 * Tests → Assigned, so each says the same thing about the same paper.
 */
import type { TeacherPaperSummaryDTO } from '@/types';

/** Newest first — the paper just set is the one to lead with. */
function newestFirst(a: TeacherPaperSummaryDTO, b: TeacherPaperSummaryDTO): number {
  return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
}

/** Not started yet: what the banner announces as new. */
export function unstartedPapers(
  papers: readonly TeacherPaperSummaryDTO[],
): TeacherPaperSummaryDTO[] {
  return papers.filter((paper) => !paper.attempt).sort(newestFirst);
}

/**
 * Still to do: not started, or started and not submitted. What the bell tells
 * a student about — and all it tells them about.
 */
export function pendingPapers(papers: readonly TeacherPaperSummaryDTO[]): TeacherPaperSummaryDTO[] {
  return papers.filter((paper) => paper.attempt?.status !== 'submitted').sort(newestFirst);
}
