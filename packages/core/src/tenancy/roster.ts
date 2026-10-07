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
 *
 * Two predicates, deliberately — "is this student mine" and "is this class
 * mine". List-shaped variants (roster ids, assigned classroom ids) were written
 * first and never called: the routes that need a roster express it as a Prisma
 * filter on the query they were already running, which avoids loading ids only
 * to feed them back as an `in` clause.
 *
 * Each has a class-teacher twin (`isClassTeacherOf*`): the class teacher of a
 * room is on it like any subject teacher, and additionally looks after its
 * roster, which is the narrower question those answer.
 */

import { prisma } from '@cwy/db';

/**
 * The two ways a member of staff is ON a classroom: holding a subject in it, or
 * being its class teacher. As a Prisma filter, because every caller below is
 * already running a classroom query and this is one more condition on it.
 */
function staffOnClassroom(tenantId: string, staffMembershipId: string) {
  return {
    OR: [
      { teacherScope: { some: { membershipId: staffMembershipId, tenantId } } },
      { classTeacherMembershipId: staffMembershipId },
    ],
  };
}

/**
 * Is this specific student on this staff member's roster?
 *
 * Their roster is every class they hold a subject in or are class teacher of.
 * Which SUBJECTS of that student they may read is a narrower question, answered
 * per classroom in apps/api's teacherScope — this is only "is the child theirs".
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
        ...staffOnClassroom(tenantId, staffMembershipId),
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

/**
 * Is this classroom one this staff member is assigned to?
 *
 * Holding ANY subject in the class, or being its class teacher, is what being
 * assigned to it means. There is no separate "is on this class" record to
 * consult — one existed, derived from these same rows, and the pair could only
 * ever drift.
 */
export async function staffOwnsClassroom(
  tenantId: string,
  staffMembershipId: string,
  classroomId: string,
): Promise<boolean> {
  const row = await prisma.classroom.findFirst({
    where: { id: classroomId, tenantId, ...staffOnClassroom(tenantId, staffMembershipId) },
    select: { id: true },
  });
  return row !== null;
}

/**
 * Is this staff member the class teacher of this classroom?
 *
 * The narrower relationship, for what only a class teacher may do whatever the
 * school's toggles say: add students to their class and reset their passwords.
 * Paired with the `manage:class-roster` capability — that one says a TEACHER
 * may do this kind of thing at all, this says "in this room".
 */
export async function isClassTeacherOf(
  tenantId: string,
  staffMembershipId: string,
  classroomId: string,
): Promise<boolean> {
  const row = await prisma.classroom.findFirst({
    where: { id: classroomId, tenantId, archivedAt: null, classTeacherMembershipId: staffMembershipId },
    select: { id: true },
  });
  return row !== null;
}

/** Is this student enrolled in a class this staff member is class teacher of? */
export async function isClassTeacherOfStudent(
  tenantId: string,
  staffMembershipId: string,
  studentUserId: string,
): Promise<boolean> {
  const link = await prisma.classroomEnrollment.findFirst({
    where: {
      tenantId,
      leftAt: null,
      classroom: { tenantId, archivedAt: null, classTeacherMembershipId: staffMembershipId },
      membership: { tenantId, role: 'STUDENT', userId: studentUserId },
    },
    select: { id: true },
  });
  return link !== null;
}

/** The live classrooms this staff member is class teacher of. */
export async function classTeacherClassroomIds(
  tenantId: string,
  staffMembershipId: string,
): Promise<string[]> {
  const rows = await prisma.classroom.findMany({
    where: { tenantId, archivedAt: null, classTeacherMembershipId: staffMembershipId },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}
