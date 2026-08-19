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
 */

import { prisma } from '@cwy/db';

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
        teacherScope: { some: { membershipId: staffMembershipId, tenantId } },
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
 * Holding ANY subject in the class is what being assigned to it means. There is
 * no separate "is on this class" record to consult — one existed, derived from
 * these same rows, and the pair could only ever drift.
 */
export async function staffOwnsClassroom(
  tenantId: string,
  staffMembershipId: string,
  classroomId: string,
): Promise<boolean> {
  const row = await prisma.classroomTeacherScope.findFirst({
    where: { tenantId, membershipId: staffMembershipId, classroomId },
    select: { id: true },
  });
  return row !== null;
}
