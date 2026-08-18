import type { Request } from 'express';
import { prisma } from '@cwy/db';
import { can, staffTeachesStudent, scopeOfStudentInTenant } from '@cwy/core';
import type { Board, Grade } from '@cwy/config';
import { capabilityContext } from '../middleware/tenant';

/**
 * Shared authorization predicates.
 *
 * Extracted so the reports, dashboard and teacher routers cannot drift apart on
 * what "may this caller see this student" means.
 *
 * What changed with tenancy, and why it matters:
 *
 *  - `user.role === 'ADMIN'` as an all-data bypass is GONE. There is no role
 *    that reads every student on the platform. A school admin reads their own
 *    tenant; a platform operator reads a tenant only through an audited support
 *    action, which `can()` gates behind `supportAccess`.
 *  - the teacher relationship no longer comes from paper history. It comes from
 *    ClassroomEnrollment — see staffTeachesStudent() and the note in
 *    packages/core/src/students.ts about what the old rule got wrong.
 *  - every check is now scoped by tenant FIRST. An id from another workspace
 *    fails before any relationship is even considered.
 */

/** May the caller see this student's data? */
export async function canAccessStudent(req: Request, studentId: string): Promise<boolean> {
  const user = req.user;
  const tenant = req.tenant;
  const membership = req.membership;
  if (!user || !tenant || !membership) return false;

  // A student reads only themselves — and only in a workspace where they are
  // an active member, which requireTenantContext has already established.
  if (user.id === studentId) return true;

  const ctx = capabilityContext(req);

  // Whole-tenant read: school admins, and platform operators inside an audited
  // support action. Still bounded by the tenant — never "all students".
  if (can(ctx, 'read:tenant-students')) {
    const target = await prisma.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId: tenant.id, userId: studentId } },
      select: { status: true, role: true },
    });
    return target?.status === 'ACTIVE' && target.role === 'STUDENT';
  }

  // Roster read: teachers and counsellors, bounded to their own classrooms.
  if (can(ctx, 'read:assigned-students')) {
    return staffTeachesStudent(tenant.id, membership.id, studentId);
  }

  return false;
}

/** May the caller see this exam session's reports? */
export async function canAccessPaper(req: Request, studentPaperId: string): Promise<boolean> {
  const tenant = req.tenant;
  if (!tenant) return false;

  // Loaded WITH the tenant filter rather than by bare id: a session belonging to
  // another workspace must not even be found here, or the ownership check below
  // would be evaluating a row the caller was never entitled to know exists.
  const session = await prisma.studentPaper.findFirst({
    where: { id: studentPaperId, tenantId: tenant.id },
    select: { studentId: true },
  });
  if (!session) return false;

  return canAccessStudent(req, session.studentId);
}

/**
 * The student's own board+grade scope, within the current tenant.
 *
 * Practice, scaffold, drills, diagnostic and challenge are all student-only
 * surfaces scoped to the caller's own cohort, and each had its own copy of this
 * helper. One copy, one meaning.
 */
export function studentScope(req: Request): { board: Board; grade: Grade } | null {
  const membership = req.membership;
  if (!membership || membership.role !== 'STUDENT') return null;
  return membership.board && membership.grade
    ? { board: membership.board, grade: membership.grade }
    : null;
}

/**
 * The scope a *subject* student is currently in — not the caller's.
 *
 * Student-level reports are read by the student and by their teacher, and both
 * want the same answer: the cohort that student is in today, IN THIS WORKSPACE.
 * The same person may sit a different cohort elsewhere, and a report addressed
 * to a school must state the one the school teaches.
 */
export async function scopeOfStudent(
  tenantId: string,
  studentId: string,
): Promise<{ board: Board; grade: Grade } | null> {
  return scopeOfStudentInTenant(tenantId, studentId);
}
