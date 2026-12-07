import type { Prisma } from '@cwy/db';

export interface PlacementClassroom {
  id: string;
  board: string;
  grade: string;
  section: string | null;
}

export interface Placement {
  changed: boolean;
  leftClassroomIds: string[];
  scopeChanged: boolean;
}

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
