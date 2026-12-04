import { prisma } from '@cwy/db';

function staffOnClassroom(tenantId: string, staffMembershipId: string) {
  return {
    OR: [
      { teacherScope: { some: { membershipId: staffMembershipId, tenantId } } },
      { classTeacherMembershipId: staffMembershipId },
    ],
  };
}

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

export async function isClassTeacherOf(
  tenantId: string,
  staffMembershipId: string,
  classroomId: string,
): Promise<boolean> {
  const row = await prisma.classroom.findFirst({
    where: {
      id: classroomId,
      tenantId,
      archivedAt: null,
      classTeacherMembershipId: staffMembershipId,
    },
    select: { id: true },
  });
  return row !== null;
}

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

export function staffClassroomsWhere(tenantId: string, staffMembershipId: string) {
  return { tenantId, ...staffOnClassroom(tenantId, staffMembershipId) };
}

export async function studentInClassroomNow(
  tenantId: string,
  studentUserId: string,
  classroomId: string,
): Promise<boolean> {
  const link = await prisma.classroomEnrollment.findFirst({
    where: {
      tenantId,
      classroomId,
      leftAt: null,
      classroom: { tenantId, archivedAt: null },
      membership: { tenantId, role: 'STUDENT', userId: studentUserId },
    },
    select: { id: true },
  });
  return link !== null;
}

export async function staffTaughtStudentInClassroom(
  tenantId: string,
  staffMembershipId: string,
  studentUserId: string,
  classroomId: string,
): Promise<boolean> {
  const link = await prisma.classroomEnrollment.findFirst({
    where: {
      tenantId,
      classroomId,
      classroom: { id: classroomId, ...staffClassroomsWhere(tenantId, staffMembershipId) },
      membership: { tenantId, role: 'STUDENT', userId: studentUserId },
    },
    select: { id: true },
  });
  return link !== null;
}
