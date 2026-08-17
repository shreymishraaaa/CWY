import type { Request } from 'express';
import { prisma } from '@cwy/db';
import { teacherTeachesStudent } from '@cwy/core';
import type { Board, Grade } from '@cwy/config';

/**
 * Shared authorization predicates.
 *
 * Extracted so the reports, dashboard and teacher routers cannot drift apart on
 * what "may this caller see this student" means. The rule in all three: the
 * student themselves, an ADMIN, or a TEACHER who actually teaches that student —
 * meaning the student has sat at least one paper that teacher created.
 */

/** May the caller see this student's data? */
export async function canAccessStudent(req: Request, studentId: string): Promise<boolean> {
  const user = req.user;
  if (!user) return false;
  if (user.id === studentId || user.role === 'ADMIN') return true;
  if (user.role === 'TEACHER') return teacherTeachesStudent(user.id, studentId);
  return false;
}

/** May the caller see this exam session's reports? */
export async function canAccessPaper(req: Request, studentPaperId: string): Promise<boolean> {
  const user = req.user;
  if (!user) return false;

  const session = await prisma.studentPaper.findUnique({
    where: { id: studentPaperId },
    select: { studentId: true },
  });
  if (!session) return false;

  return canAccessStudent(req, session.studentId);
}

/**
 * The student's own board+grade scope.
 *
 * Practice, scaffold, drills, diagnostic and challenge are all student-only
 * surfaces scoped to the caller's own cohort, and each had its own copy of this
 * three-line helper. One copy, one meaning.
 */
export function studentScope(req: Request): { board: Board; grade: Grade } | null {
  const { board, grade } = req.user ?? {};
  return board && grade ? { board, grade } : null;
}

/**
 * The scope a *subject* student is currently in — not the caller's.
 *
 * Student-level reports are read by the student and by their teacher, and both
 * want the same answer: the cohort that student is in today. Deriving it from
 * the row rather than from `scopeFor(req, req.query)` means a teacher does not
 * have to guess the right query parameters, and a student cannot widen their own
 * view by supplying them.
 *
 * A student keeps every row they earned in a previous board or grade, so any
 * aggregate over `studentId` alone silently mixes cohorts. Callers use this to
 * scope, and to key the cache — see StudentScopePeriod for the history.
 */
export async function scopeOfStudent(
  studentId: string,
): Promise<{ board: Board; grade: Grade } | null> {
  const row = await prisma.user.findUnique({
    where: { id: studentId },
    select: { board: true, grade: true },
  });
  return row?.board && row.grade ? { board: row.board, grade: row.grade } : null;
}
