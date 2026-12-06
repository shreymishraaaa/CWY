import { getActiveAcademicYear, prisma, setTenantBoards, TenantBoardError } from '@cwy/db';
import {
  classifyLoginIdentifier,
  logger,
  normalizeLoginIdentifier,
  type Board,
  type Grade,
  type MembershipRole,
  type SignupPolicy,
} from '@cwy/config';
import {
  ClassroomError,
  generateTemporaryPassword,
  studentTemporaryPassword,
  internalEmailFor,
  resolveTeacherClasses,
  writeAudit,
  writeTeacherClasses,
  type TeacherClassesInput,
} from '@cwy/core';
import { auth } from '../auth';
import { setUserPassword } from './setPassword';

export interface ActorContext {
  userId: string;
  membershipId?: string | null;
  requestId?: string | null;
}

export interface CreatedCredential {
  userId: string;
  temporaryPassword: string;
}

export interface CreatedStudent extends CreatedCredential {
  loginId: string;
}

export class ProvisioningError extends Error {
  constructor(
    message: string,
    public readonly status: number = 400,
  ) {
    super(message);
    this.name = 'ProvisioningError';
  }
}

export interface CreateStudentInput {
  tenantId: string;
  actor: ActorContext;
  name: string;
  email?: string;
  loginId: string;
  board: Board;
  grade: Grade;
  section?: string;
  admissionNumber?: string;
  rollNumber?: string;
  classroomId?: string;
  parentEmail?: string;
}

export async function createStudent(input: CreateStudentInput): Promise<CreatedStudent> {
  const {
    tenantId,
    actor,
    name,
    board,
    grade,
    section,
    admissionNumber,
    rollNumber,
    classroomId,
    parentEmail,
  } = input;
  const loginId = input.loginId.trim();

  const normalized = normalizeLoginIdentifier(loginId);
  if (!normalized) throw new ProvisioningError('Enter a valid admission number.');

  const clash = await prisma.tenantLoginIdentifier.findUnique({
    where: { tenantId_identifierNormalized: { tenantId, identifierNormalized: normalized } },
    select: { id: true },
  });
  if (clash) {
    throw new ProvisioningError(
      `The admission number "${loginId}" is already in use at this school.`,
      409,
    );
  }

  const temporaryPassword = studentTemporaryPassword(loginId);
  if (!temporaryPassword) throw new ProvisioningError('Enter a valid admission number.');
  const email = input.email?.trim().toLowerCase() || internalEmailFor(tenantId, normalized);

  const existingEmail = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existingEmail) {
    throw new ProvisioningError('That email address already has a CWY account.', 409);
  }

  await auth.api.signUpEmail({ body: { email, password: temporaryPassword, name } });

  const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });

  try {
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          credentialMode: 'TENANT_MANAGED',
          credentialManagerTenantId: tenantId,
          mustChangePassword: true,
          emailVerified: true,
          parentEmail: parentEmail ?? null,
          onboardedAt: new Date(),
        },
      });

      const membership = await tx.tenantMembership.create({
        data: {
          tenantId,
          userId: user.id,
          role: 'STUDENT',
          status: 'ACTIVE',
          createdByMembershipId: actor.membershipId ?? null,
        },
        select: { id: true },
      });

      await tx.studentMembershipProfile.create({
        data: {
          membershipId: membership.id,
          tenantId,
          board,
          grade,
          section: section ?? null,
          admissionNumber: admissionNumber ?? null,
          rollNumber: rollNumber ?? null,
        },
      });

      await tx.studentScopePeriod.create({
        data: { tenantId, membershipId: membership.id, board, grade, reason: 'ONBOARDING' },
      });

      await tx.tenantLoginIdentifier.create({
        data: {
          tenantId,
          userId: user.id,
          type: classifyLoginIdentifier(loginId),
          identifierNormalized: normalized,
          displayIdentifier: loginId,
        },
      });

      if (classroomId) {
        const classroom = await tx.classroom.findFirst({
          where: { id: classroomId, tenantId },
          select: { id: true },
        });
        if (!classroom) throw new ProvisioningError('That class does not exist.', 404);

        await tx.classroomEnrollment.create({
          data: { classroomId, membershipId: membership.id, tenantId },
        });
      }

      await writeAudit(
        {
          action: 'STUDENT_CREATED',
          tenantId,
          actorUserId: actor.userId,
          actorMembershipId: actor.membershipId ?? null,
          targetUserId: user.id,
          targetMembershipId: membership.id,
          metadata: { board, grade, section, admissionNumber, rollNumber, classroomId, loginId },
          requestId: actor.requestId ?? null,
        },
        tx,
      );
    });
  } catch (err) {
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {
      logger.error('Failed to clean up orphaned user after provisioning rollback', {
        userId: user.id,
        tenantId,
      });
    });
    throw err;
  }

  return { userId: user.id, temporaryPassword, loginId };
}

export interface CreateStaffInput {
  tenantId: string;
  actor: ActorContext;
  email: string;
  name: string;
  role: Extract<MembershipRole, 'SCHOOL_ADMIN' | 'TEACHER'>;
  provisionedByPlatform?: boolean;
  classes?: TeacherClassesInput;
}

export async function createStaff(
  input: CreateStaffInput,
): Promise<{ userId: string; membershipId: string; temporaryPassword: string | null }> {
  const { tenantId, actor, name, role } = input;
  const email = input.email.trim().toLowerCase();
  const byPlatform = input.provisionedByPlatform === true;

  const classes = input.classes
    ? await resolveTeacherClasses(prisma, tenantId, input.classes).catch((err: unknown) => {
        if (err instanceof ClassroomError) throw new ProvisioningError(err.message, err.status);
        throw err;
      })
    : null;

  const existing = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      credentialMode: true,
      platformRole: true,
      emailVerified: true,
      memberships: { where: { tenantId }, select: { provisionedByPlatform: true } },
    },
  });

  if (existing?.memberships[0]?.provisionedByPlatform && !byPlatform) {
    throw new ProvisioningError(
      'That account was added by CWY and can only be changed by CWY. Contact CWY support.',
      403,
    );
  }

  let userId: string;
  let temporaryPassword: string | null = null;

  if (existing) {
    if (existing.credentialMode === 'TENANT_MANAGED') {
      throw new ProvisioningError(
        'That address belongs to a school-managed student account and cannot be made staff.',
        409,
      );
    }
    if (!existing.emailVerified) {
      throw new ProvisioningError(
        'An unverified account already uses that address. Ask the person to verify their email, then add them again.',
        409,
      );
    }
    if (existing.platformRole !== 'USER' && !byPlatform) {
      throw new ProvisioningError('That address cannot be added as staff here.', 409);
    }
    userId = existing.id;
  } else {
    temporaryPassword = generateTemporaryPassword();
    await auth.api.signUpEmail({ body: { email, password: temporaryPassword, name } });
    const created = await prisma.user.findUniqueOrThrow({
      where: { email },
      select: { id: true },
    });
    userId = created.id;
    await prisma.user.update({
      where: { id: userId },
      data: {
        mustChangePassword: true,
        onboardedAt: new Date(),
        emailVerified: true,
      },
    });
  }

  const membership = await prisma.$transaction(async (tx) => {
    const created = await tx.tenantMembership.upsert({
      where: { tenantId_userId: { tenantId, userId } },
      create: {
        tenantId,
        userId,
        role,
        status: 'ACTIVE',
        createdByMembershipId: actor.membershipId ?? null,
        provisionedByPlatform: byPlatform,
      },
      update: {
        role,
        status: 'ACTIVE',
        leftAt: null,
        ...(byPlatform ? { provisionedByPlatform: true } : {}),
      },
      select: { id: true },
    });

    const written = classes
      ? await writeTeacherClasses(tx, {
          tenantId,
          membershipId: created.id,
          resolved: classes,
          mode: 'merge',
        })
      : null;

    await writeAudit(
      {
        action: 'STAFF_CREATED',
        tenantId,
        actorUserId: actor.userId,
        actorMembershipId: actor.membershipId ?? null,
        targetUserId: userId,
        targetMembershipId: created.id,
        metadata: {
          role,
          attachedExisting: Boolean(existing),
          provisionedByPlatform: byPlatform,
          scopeCount: written?.scopeCount ?? null,
          classTeacherOf: written?.classTeacherOf ?? null,
        },
        requestId: actor.requestId ?? null,
      },
      tx,
    );

    return created;
  });

  logger.info('Staff provisioned', { tenantId, userId, role });
  return { userId, membershipId: membership.id, temporaryPassword };
}

export async function resetCredential({
  tenantId,
  actor,
  targetUserId,
  reason,
  temporaryPassword: issued,
}: {
  tenantId: string | null;
  actor: ActorContext;
  targetUserId: string;
  reason?: string;
  temporaryPassword?: string;
}): Promise<{ temporaryPassword: string }> {
  const temporaryPassword = issued ?? generateTemporaryPassword();

  await setUserPassword(targetUserId, temporaryPassword);

  await prisma.user.update({
    where: { id: targetUserId },
    data: { mustChangePassword: true, passwordChangedAt: new Date() },
  });

  const revoked = await prisma.session.deleteMany({ where: { userId: targetUserId } });

  await writeAudit({
    action: 'PASSWORD_RESET_ISSUED',
    tenantId,
    actorUserId: actor.userId,
    actorMembershipId: actor.membershipId ?? null,
    targetUserId,
    metadata: { sessionsRevoked: revoked.count, reason: reason?.slice(0, 500) ?? null },
    requestId: actor.requestId ?? null,
  });

  logger.info('Credential reset', { tenantId, targetUserId, actorId: actor.userId });
  return { temporaryPassword };
}

export async function createTenantWithAdmin({
  actor,
  name,
  slug,
  signupPolicy,
  boards,
  adminEmail,
  adminName,
}: {
  actor: ActorContext;
  name: string;
  slug: string;
  signupPolicy: SignupPolicy;
  boards: Board[];
  adminEmail: string;
  adminName: string;
}): Promise<{
  tenantId: string;
  slug: string;
  adminUserId: string;
  adminTemporaryPassword: string | null;
}> {
  const taken = await prisma.tenant.findUnique({ where: { slug }, select: { id: true } });
  if (taken) throw new ProvisioningError('That URL is already taken.', 409);

  const year = await getActiveAcademicYear(prisma);
  const tenant = await prisma
    .$transaction(async (tx) => {
      const row = await tx.tenant.create({
        data: {
          name,
          slug,
          type: 'SCHOOL',
          status: 'ACTIVE',
          signupPolicy,
          currentAcademicYearId: year.id,
        },
        select: { id: true, slug: true },
      });
      await setTenantBoards(tx, row.id, boards);
      return row;
    })
    .catch((err: unknown) => {
      if (err instanceof TenantBoardError) throw new ProvisioningError(err.message, err.status);
      throw err;
    });

  await writeAudit({
    action: 'TENANT_CREATED',
    tenantId: tenant.id,
    actorUserId: actor.userId,
    targetResourceId: tenant.id,
    metadata: { name, slug, signupPolicy, boards, academicYear: year.label },
    requestId: actor.requestId ?? null,
  });

  const admin = await createStaff({
    tenantId: tenant.id,
    actor,
    email: adminEmail,
    name: adminName,
    role: 'SCHOOL_ADMIN',
    provisionedByPlatform: true,
  });

  return {
    tenantId: tenant.id,
    slug: tenant.slug,
    adminUserId: admin.userId,
    adminTemporaryPassword: admin.temporaryPassword,
  };
}
