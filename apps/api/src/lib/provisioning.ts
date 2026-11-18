/**
 * Creating tenants, staff and students.
 *
 * One domain service, called by both the single-create and bulk-import routes.
 * A second "fast path" for bulk is how the two drift until an imported student
 * differs from a created one in some field nobody thought to compare — so bulk
 * import loops over exactly this code.
 *
 * Every function here builds a whole identity graph — user, membership, profile,
 * scope period, login identifier — inside ONE transaction. A partially created
 * student is the worst outcome available: they exist enough to occupy their
 * admission number and not enough to sign in, and fixing it needs a database
 * console.
 */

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
  /** Shown to the staff member ONCE and never persisted in plaintext. */
  temporaryPassword: string;
}

export interface CreatedStudent extends CreatedCredential {
  /** The sign-in ID as the school typed it — echoed so the slip can be printed. */
  loginId: string;
}

/**
 * Thrown for conditions a caller should turn into a 4xx with a real message.
 *
 * The message is the contract — routes pass it straight to the staff member, so
 * it has to read as something they can act on ("that ID is already in use at
 * this school"), not as an error code they have to look up.
 */
export class ProvisioningError extends Error {
  constructor(
    message: string,
    public readonly status: number = 400,
  ) {
    super(message);
    this.name = 'ProvisioningError';
  }
}

// ── Students ────────────────────────────────────────────────────────────────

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

/**
 * Create one rostered student.
 *
 * Ordering note, which is the subtle part: Better Auth's sign-up runs BEFORE the
 * transaction, because it manages its own `User` and `Account` rows and cannot
 * enlist in ours. So the only reachable partial state is a `User` with no
 * membership — an orphan that owns nothing and can reach nothing — rather than a
 * membership pointing at an account that cannot sign in. Of the two that is much
 * the safer one, and the catch block below cleans it up anyway.
 */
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

  // Checked before creating anything, so the common case fails with a message a
  // staff member can act on rather than through a constraint violation halfway
  // in. The unique index remains the actual guarantee — this check can lose a
  // race, the index cannot.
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

  // The admission number is the first password (`studentTemporaryPassword`).
  // Nobody has to write a password on a slip, and the student must replace it
  // at first sign-in: it is as private as the number itself, which is not.
  const temporaryPassword = studentTemporaryPassword(loginId);
  if (!temporaryPassword) throw new ProvisioningError('Enter a valid admission number.');
  // A real address when the school has one, otherwise a reserved `.invalid`
  // synthetic that can never receive mail. Either way it is never shown to the
  // student as "their email".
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
          // The staff member has seen this password. It is only as private as
          // the slip it is written on until the student replaces it.
          mustChangePassword: true,
          // A synthetic address has nothing to verify, and a real one supplied
          // by a school has not been proven by the student either. Marking it
          // verified keeps the account usable without ever sending to it.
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
        // Verified to belong to THIS tenant. A classroom id from another school
        // would otherwise enrol a student across the boundary.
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
          // Safe fields only. Never the temporary password.
          metadata: { board, grade, section, admissionNumber, rollNumber, classroomId, loginId },
          requestId: actor.requestId ?? null,
        },
        tx,
      );
    });
  } catch (err) {
    // The transaction rolled back but the Better Auth user did not. Remove it,
    // so a retry with the same admission number is not blocked by a half-created
    // account nobody can see or use.
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {
      logger.error('Failed to clean up orphaned user after provisioning rollback', {
        userId: user.id,
        tenantId,
      });
    });
    throw err;
  }

  // No per-student log line: a 500-row import calls this 500 times, and the
  // route already logs the summary while every student gets an audit row. The
  // audit trail is the record here; the log is for operators watching a process.
  return { userId: user.id, temporaryPassword, loginId };
}

// ── Staff ───────────────────────────────────────────────────────────────────

export interface CreateStaffInput {
  tenantId: string;
  actor: ActorContext;
  email: string;
  name: string;
  role: Extract<MembershipRole, 'SCHOOL_ADMIN' | 'TEACHER'>;
  /**
   * The creator is CWY — a platform operator, directly or through audited
   * support. Such a membership cannot be suspended, re-roled or reset by anyone
   * inside the school. Decided by the CALLER from the request, never from a body.
   */
  provisionedByPlatform?: boolean;
  /** A teacher's classes and class-teacher room, written in the same transaction. */
  classes?: TeacherClassesInput;
}

/**
 * Create or attach a staff member.
 *
 * Staff are SELF_MANAGED: their credential belongs to them, and a school cannot
 * reset it. That is the point — a school admin who could reset a colleague's
 * password could take over their account, and staff accounts are the ones with
 * authority over student data.
 *
 * An existing CWY account is attached rather than duplicated, so a teacher who
 * works at two schools is one person with two memberships.
 *
 * What they teach can be stated here, but is still stored only where it always
 * was: per classroom, in ClassroomTeacherScope (and the class teacher on the
 * Classroom), written by `writeTeacherClasses` — the same rules the classroom
 * editor applies. 'Teaches Mathematics' school-wide would not answer which
 * students they may see or whose paper they may read, so it is never kept.
 *
 * The classes are validated BEFORE anything is created: a unit typo must not
 * leave a teacher behind with no classes and a password already shown.
 */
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

  // Re-adding someone who is already here updates their role. For an account
  // CWY put in, that would be a school demoting CWY's admin through the back
  // door of the create form — the same change the staff route refuses.
  if (existing?.memberships[0]?.provisionedByPlatform && !byPlatform) {
    throw new ProvisioningError(
      'That account was added by CWY and can only be changed by CWY. Contact CWY support.',
      403,
    );
  }

  let userId: string;
  let temporaryPassword: string | null = null;

  if (existing) {
    // A tenant-managed student must not be silently turned into staff: the
    // school that manages their credential would then hold reset authority over
    // an account with roster access here.
    if (existing.credentialMode === 'TENANT_MANAGED') {
      throw new ProvisioningError(
        'That address belongs to a school-managed student account and cannot be made staff.',
        409,
      );
    }
    // Sign-up is open and does not require verification, so an unverified
    // account proves only that someone typed this address first. Attaching it
    // would hand a staff role to whoever registered the principal's email
    // before CWY created the school.
    if (!existing.emailVerified) {
      throw new ProvisioningError(
        'An unverified account already uses that address. Ask the person to verify their email, then add them again.',
        409,
      );
    }
    // A platform operator's identity is CWY's. A school attaching one would
    // gain a membership it can suspend (signing them out everywhere) and, with
    // it, a foothold on the most privileged account on the platform.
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
        /*
         * Verified on creation, because an operator already vouched for it.
         *
         * Email confirmation answers "does the person signing up control this
         * address?", and that question only exists for SELF-signup. Here an
         * authenticated admin typed a colleague's address, and the temporary
         * password is delivered out of band — so a confirmation mail proves
         * nothing and gates everything. Leaving it false is what stranded every
         * school admin created by `createTenantWithAdmin` on /verify-email,
         * waiting for a mail that Resend may not even be configured to send.
         *
         * `createStudent` already reasons this way for the same reason.
         */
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
      // Re-inviting someone who left restores them rather than erroring. The
      // protection only ever turns ON here: a school re-adding a member must not
      // be a way to strip CWY's.
      update: {
        role,
        status: 'ACTIVE',
        leftAt: null,
        ...(byPlatform ? { provisionedByPlatform: true } : {}),
      },
      select: { id: true },
    });

    // Merge, not replace: someone attached from another school, or re-added
    // here, keeps what they already teach.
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

// ── Credential reset ────────────────────────────────────────────────────────

/**
 * Issue a new temporary password for anyone.
 *
 * The mechanism is identical whoever the target is — set the password, force a
 * change, revoke sessions, audit — so there is one implementation. What differs is
 * who may ask, and that is decided ENTIRELY by the caller: capability, the
 * relationship to the target, and for a student `mayTenantResetCredential()` for
 * credential ownership. This function performs the reset; it does not decide
 * whether it is allowed. Do not call it without those checks above it.
 */
export async function resetCredential({
  tenantId,
  actor,
  targetUserId,
  reason,
  temporaryPassword: issued,
}: {
  /** Null for a platform-level reset, which happens outside any workspace. */
  tenantId: string | null;
  actor: ActorContext;
  targetUserId: string;
  reason?: string;
  /**
   * The password to issue. A school student's is their admission number
   * (`studentTemporaryPassword`); everyone else gets a generated one.
   */
  temporaryPassword?: string;
}): Promise<{ temporaryPassword: string }> {
  const temporaryPassword = issued ?? generateTemporaryPassword();

  await setUserPassword(targetUserId, temporaryPassword);

  await prisma.user.update({
    where: { id: targetUserId },
    data: { mustChangePassword: true, passwordChangedAt: new Date() },
  });

  // Revoked AFTER the new password is set, so there is no window where the old
  // one still works. Anyone holding a stolen session is out immediately, which
  // is usually why a reset was requested.
  const revoked = await prisma.session.deleteMany({ where: { userId: targetUserId } });

  await writeAudit({
    action: 'PASSWORD_RESET_ISSUED',
    tenantId,
    actorUserId: actor.userId,
    actorMembershipId: actor.membershipId ?? null,
    targetUserId,
    // The reason is staff-supplied free text; the password never appears.
    metadata: { sessionsRevoked: revoked.count, reason: reason?.slice(0, 500) ?? null },
    requestId: actor.requestId ?? null,
  });

  logger.info('Credential reset', { tenantId, targetUserId, actorId: actor.userId });
  return { temporaryPassword };
}

// ── Tenants ─────────────────────────────────────────────────────────────────

/**
 * Create a school and its first admin together.
 *
 * Together, deliberately: a tenant with no admin is a state with no owner, and
 * the only way out of it is a platform operator noticing. Provisioning both in
 * one call removes the state entirely.
 */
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

  // The school and its curriculum together: a school that exists with nothing
  // offered cannot be given a classroom, so its admin's first screen would be
  // a dead end until someone ticked a whole syllabus by hand.
  //
  // The boards are written as TenantBoard rows by the one function that owns
  // them — they are what the school may teach, and the school cannot change
  // them — and that function offers each new board's curriculum as it goes.
  //
  // A new school starts on the platform's active year — what activating a
  // year means — and from then on moves only when its principal starts the
  // next one. Its curriculum (via `setTenantBoards`) follows that column.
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
    // CWY made this school's first admin, so nobody the school adds can remove
    // them — only CWY can, through support or the platform console.
    provisionedByPlatform: true,
  });

  return {
    tenantId: tenant.id,
    slug: tenant.slug,
    adminUserId: admin.userId,
    adminTemporaryPassword: admin.temporaryPassword,
  };
}
