/**
 * Placing a student in a class — the one write behind every class change.
 *
 * A student is in one current class at a time. Moving them (a section change,
 * a promotion to the next grade, re-enrolling a returning student after a new
 * year) is the same three facts written together, and written in one place so
 * no path can write two of them and forget the third:
 *
 *   1. their place in every other current class ends (`leftAt`), and their
 *      place in the new one begins — re-opened if they were in it before;
 *   2. their profile's board, grade and section become the new class's,
 *      because the class is the one place a cohort is stated;
 *   3. a change of board or grade closes their open scope period and opens a
 *      PROGRESSION one, so their academic history shows when it changed.
 *
 * Nothing is deleted. An ended place keeps its dates, and every sitting from
 * the old class stays — its teachers read it in Past records.
 */

import type { Prisma } from '@cwy/db';

export interface PlacementClassroom {
  id: string;
  board: string;
  grade: string;
  section: string | null;
}

export interface Placement {
  /** False when the student was already in exactly this class. */
  changed: boolean;
  /** The current classes they left. */
  leftClassroomIds: string[];
  /** Their board or grade changed with the class. */
  scopeChanged: boolean;
}

/**
 * Put one student in `classroom`, ending their place in any other current
 * class. Run inside the caller's transaction: the caller has already checked
 * the classroom is this tenant's, current and not archived, and that it may
 * move this student.
 */
export async function placeStudentInClassroom(
  tx: Prisma.TransactionClient,
  args: {
    tenantId: string;
    membershipId: string;
    classroom: PlacementClassroom;
    now?: Date;
  },
): Promise<Placement> {
  const { tenantId, membershipId, classroom } = args;
  const now = args.now ?? new Date();

  const current = await tx.classroomEnrollment.findMany({
    where: { tenantId, membershipId, leftAt: null, classroom: { archivedAt: null } },
    select: { id: true, classroomId: true },
  });
  const leaving = current.filter((place) => place.classroomId !== classroom.id);
  const alreadyThere = current.some((place) => place.classroomId === classroom.id);

  const profile = await tx.studentMembershipProfile.findUnique({
    where: { membershipId },
    select: { board: true, grade: true, section: true },
  });
  const scopeChanged =
    !profile || profile.board !== classroom.board || profile.grade !== classroom.grade;

  if (
    alreadyThere &&
    leaving.length === 0 &&
    !scopeChanged &&
    profile?.section === classroom.section
  ) {
    return { changed: false, leftClassroomIds: [], scopeChanged: false };
  }

  if (leaving.length > 0) {
    await tx.classroomEnrollment.updateMany({
      where: { id: { in: leaving.map((place) => place.id) } },
      data: { leftAt: now },
    });
  }

  await tx.classroomEnrollment.upsert({
    where: { classroomId_membershipId: { classroomId: classroom.id, membershipId } },
    create: { tenantId, classroomId: classroom.id, membershipId, enrolledAt: now },
    // Back in a class they were in before: the place re-opens from today.
    update: alreadyThere ? {} : { leftAt: null, enrolledAt: now },
  });

  await tx.studentMembershipProfile.update({
    where: { membershipId },
    data: { board: classroom.board, grade: classroom.grade, section: classroom.section },
  });

  if (scopeChanged) {
    await tx.studentScopePeriod.updateMany({
      where: { tenantId, membershipId, endedAt: null },
      data: { endedAt: now },
    });
    await tx.studentScopePeriod.create({
      data: {
        tenantId,
        membershipId,
        board: classroom.board,
        grade: classroom.grade,
        reason: 'PROGRESSION',
        startedAt: now,
      },
    });
  }

  return {
    changed: true,
    leftClassroomIds: leaving.map((place) => place.classroomId),
    scopeChanged,
  };
}
