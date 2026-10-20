import { academicYearOfTenant, prisma } from '@cwy/db';
import { normalizeLoginIdentifier } from '@cwy/config';
import { writeAudit } from '@cwy/core';
import { createStudent, ProvisioningError, type CreateStudentInput } from './provisioning';

/** Existing IDs identify people across years; an import never resets their credentials. */
export async function importStudent(input: CreateStudentInput, canReenroll: boolean) {
  const { tenantId, classroomId, actor } = input;
  const normalized = normalizeLoginIdentifier(input.loginId);
  if (!normalized) throw new ProvisioningError('Enter a valid login ID.');
  const identifier = await prisma.tenantLoginIdentifier.findUnique({
    where: {
      tenantId_identifierNormalized: {
        tenantId,
        identifierNormalized: normalized,
      },
    },
    select: { userId: true, displayIdentifier: true, active: true },
  });
  if (!identifier) return { ...(await createStudent(input)), existing: false };
  if (!canReenroll) {
    throw new ProvisioningError('Ask your school admin to re-enrol an existing student ID.', 403);
  }
  if (!identifier.active) throw new ProvisioningError('That student ID is inactive.', 409);

  return prisma.$transaction(async (tx) => {
    // Lock the school row: re-enrolments into one school run one at a time, and the
    // class read below cannot change year halfway through one.
    await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} FOR UPDATE`;
    const year = await academicYearOfTenant(tx, tenantId);
    const classroom = await tx.classroom.findFirst({
      where: { id: classroomId, tenantId, academicYearId: year.id, archivedAt: null },
      select: { id: true, board: true, grade: true, section: true },
    });
    if (!classroomId || !classroom) {
      throw new ProvisioningError('Choose a class in the current school year.', 409);
    }
    const member = await tx.tenantMembership.findFirst({
      where: { tenantId, userId: identifier.userId, role: 'STUDENT', status: 'ACTIVE' },
      select: {
        id: true,
        user: { select: { name: true } },
        studentProfile: { select: { board: true, grade: true } },
        classroomEnrollment: {
          where: { tenantId },
          select: { classroomId: true, leftAt: true, classroom: { select: { archivedAt: true } } },
        },
      },
    });
    const normalizedName = (name: string) =>
      name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    if (
      !member?.studentProfile ||
      normalizedName(member.user.name) !== normalizedName(input.name)
    ) {
      throw new ProvisioningError(
        'That ID belongs to a different or inactive student. Check the existing roster.',
        409,
      );
    }
    const active = member.classroomEnrollment.filter((e) => !e.leftAt && !e.classroom.archivedAt);
    if (active.some((e) => e.classroomId !== classroom.id)) {
      throw new ProvisioningError(
        'That student is already enrolled in another current class. Update their enrolment first.',
        409,
      );
    }
    if (active.some((e) => e.classroomId === classroom.id)) {
      return { userId: identifier.userId, loginId: identifier.displayIdentifier, existing: true };
    }
    if (!member.classroomEnrollment.some((e) => e.classroom.archivedAt && e.leftAt)) {
      throw new ProvisioningError(
        'That ID is already in use. Only students from an archived class can be re-enrolled by import.',
        409,
      );
    }
    const now = new Date();
    if (
      member.studentProfile.board !== classroom.board ||
      member.studentProfile.grade !== classroom.grade
    ) {
      await tx.studentScopePeriod.updateMany({
        where: { tenantId, membershipId: member.id, endedAt: null },
        data: { endedAt: now },
      });
      await tx.studentScopePeriod.create({
        data: {
          tenantId,
          membershipId: member.id,
          board: classroom.board,
          grade: classroom.grade,
          reason: 'PROGRESSION',
          startedAt: now,
        },
      });
    }
    await tx.studentMembershipProfile.update({
      where: { membershipId: member.id },
      data: { board: classroom.board, grade: classroom.grade, section: classroom.section },
    });
    await tx.classroomEnrollment.upsert({
      where: { classroomId_membershipId: { classroomId: classroom.id, membershipId: member.id } },
      create: { tenantId, classroomId: classroom.id, membershipId: member.id },
      update: { leftAt: null, enrolledAt: now },
    });
    await writeAudit(
      {
        action: 'CLASSROOM_ENROLLED',
        tenantId,
        actorUserId: actor.userId,
        actorMembershipId: actor.membershipId ?? null,
        targetUserId: identifier.userId,
        targetMembershipId: member.id,
        targetResourceId: classroom.id,
        metadata: { source: 'ROSTER_IMPORT' },
        requestId: actor.requestId ?? null,
      },
      tx,
    );
    return { userId: identifier.userId, loginId: identifier.displayIdentifier, existing: true };
  });
}
