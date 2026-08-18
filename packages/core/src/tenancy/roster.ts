/**
 * Who is whose student — by classroom enrolment, not by paper history.
 *
 * This replaces `teacherTeachesStudent()`, which answered the question with
 * "has this student ever sat a paper this teacher created". That was wrong in
 * both directions and quietly so:
 *
 *   - it granted access the school never did. Any student anywhere who happened
 *     to open a teacher's published paper became that teacher's student, with a
 *     PTM report and a full learning-data view attached — across classes, and
 *     before tenancy, across schools;
 *   - it withheld access the school did grant. A teacher's own class was
 *     invisible to them until someone sat one of their papers, so a newly
 *     assigned teacher saw an empty roster and no explanation.
 *
 * A roster is an administrative fact. It has to be stated by someone with the
 * authority to state it, which is what ClassroomEnrollment records.
 */

import { prisma } from '@cwy/db';

/**
 * The student membership ids a staff member may see.
 *
 * One query, returning ids rather than rows, so callers can use it as an `in`
 * filter on whatever they were already selecting instead of loading students
 * they may not need. Empty means no roster — and an empty roster must read as
 * "sees nothing", never as an unfiltered query.
 */
export async function rosterMembershipIds(
  tenantId: string,
  staffMembershipId: string,
): Promise<string[]> {
  const rows = await prisma.classroomEnrollment.findMany({
    where: {
      tenantId,
      leftAt: null,
      classroom: {
        tenantId,
        archivedAt: null,
        teachers: { some: { membershipId: staffMembershipId, tenantId } },
      },
      membership: { tenantId, status: 'ACTIVE', role: 'STUDENT' },
    },
    select: { membershipId: true },
  });
  return [...new Set(rows.map((row) => row.membershipId))];
}

/** The same roster as user ids, for the many queries still keyed on studentId. */
export async function rosterStudentIds(
  tenantId: string,
  staffMembershipId: string,
): Promise<string[]> {
  const rows = await prisma.classroomEnrollment.findMany({
    where: {
      tenantId,
      leftAt: null,
      classroom: {
        tenantId,
        archivedAt: null,
        teachers: { some: { membershipId: staffMembershipId, tenantId } },
      },
      membership: { tenantId, status: 'ACTIVE', role: 'STUDENT' },
    },
    select: { membership: { select: { userId: true } } },
  });
  return [...new Set(rows.map((row) => row.membership.userId))];
}

/**
 * Is this specific student on this staff member's roster?
 *
 * Scoped by tenant at every level of the query — the classroom, the enrolment
 * and the student's membership all carry `tenantId` — so a leaked id from
 * another school cannot match even if every other condition would.
 */
export async function staffTeachesStudent(
  tenantId: string,
  staffMembershipId: string,
  studentUserId: string,
): Promise<boolean> {
  const link = await prisma.classroomEnrollment.findFirst({
    where: {
      tenantId,
      leftAt: null,
      classroom: {
        tenantId,
        archivedAt: null,
        teachers: { some: { membershipId: staffMembershipId, tenantId } },
      },
      membership: {
        tenantId,
        status: 'ACTIVE',
        role: 'STUDENT',
        userId: studentUserId,
      },
    },
    select: { id: true },
  });
  return link !== null;
}

/** The classroom ids a staff member is assigned to teach. */
export async function assignedClassroomIds(
  tenantId: string,
  staffMembershipId: string,
): Promise<string[]> {
  const rows = await prisma.classroomTeacher.findMany({
    where: { tenantId, membershipId: staffMembershipId, classroom: { archivedAt: null } },
    select: { classroomId: true },
  });
  return rows.map((row) => row.classroomId);
}

/** Is this classroom one this staff member is assigned to? */
export async function staffOwnsClassroom(
  tenantId: string,
  staffMembershipId: string,
  classroomId: string,
): Promise<boolean> {
  const row = await prisma.classroomTeacher.findFirst({
    where: { tenantId, membershipId: staffMembershipId, classroomId },
    select: { id: true },
  });
  return row !== null;
}

/** Canonical `Subject.name`s a teacher is assigned to. Empty means unassigned. */
export async function assignedSubjectNames(
  tenantId: string,
  staffMembershipId: string,
): Promise<string[]> {
  const rows = await prisma.teacherAssignment.findMany({
    where: { tenantId, membershipId: staffMembershipId },
    select: { subject: { select: { name: true } } },
  });
  return [...new Set(rows.map((row) => row.subject.name))];
}
