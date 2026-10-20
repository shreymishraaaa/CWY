import { Router, type Response } from 'express';
import { prisma, setTenantBoards, TenantBoardError } from '@cwy/db';
import { logger } from '@cwy/config';
import {
  classroomTeacherScopeBody,
  createClassroomBody,
  createPlatformAdminBody,
  createPlatformStaffBody,
  createTenantBody,
  platformStaffStatusBody,
  platformUpdateTenantBody,
  tenantStatusBody,
} from '@cwy/config/contracts';
import {
  ClassroomError,
  createClassroom,
  findFirstPartyTenant,
  generateTemporaryPassword,
  listClassrooms,
  listOfferedCohorts,
  removeStaffMember,
  replaceClassroomTeacherScope,
  writeAudit,
} from '@cwy/core';
import { auth } from '../auth';
import { requireAuth, requirePlatformOperator, requirePlatformRole } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';
import {
  ProvisioningError,
  createStaff,
  createTenantWithAdmin,
  resetCredential,
} from '../lib/provisioning';

/**
 * The platform surface — `domain.com/admin`.
 *
 * Platform-scoped, NOT tenant-scoped: these routes deliberately do not run
 * `requireTenantContext`, because managing tenants is not an action inside one.
 *
 * The boundary this router holds is the one the whole migration is about: a
 * platform operator manages TENANTS, and that gives them no view of any
 * school's student data. There is no route here that reads a roster, a paper or
 * a report. Counts are aggregates, and even those stop at "how many".
 */
export const platformRouter: Router = Router();

platformRouter.use(requireAuth, requirePlatformOperator);

// ── Tenants ─────────────────────────────────────────────────────────────────

/** GET /api/v1/platform/tenants */
platformRouter.get(
  '/tenants',
  asyncHandler(async (_req, res) => {
    const tenants = await prisma.tenant.findMany({
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        slug: true,
        type: true,
        status: true,
        signupPolicy: true,
        createdAt: true,
        // The year the school is running — each school starts the next one
        // itself, so the schools list is where CWY sees who has.
        currentAcademicYear: { select: { id: true, label: true } },
        // Aggregate counts only. A platform operator may know a school has 400
        // students; they may not know who those students are.
        _count: { select: { memberships: true, classrooms: true } },
      },
    });

    // Broken out per role so the console can show "3 admins, 20 teachers, 400
    // students" without exposing a single name.
    const roleCounts = await prisma.tenantMembership.groupBy({
      by: ['tenantId', 'role'],
      where: { status: 'ACTIVE' },
      _count: { _all: true },
    });
    // The boards each school teaches — curriculum, not student data. Read from
    // `TenantBoard`, the record CWY sets, not inferred from this year's
    // offerings: a board with nothing ticked yet is still the school's board.
    const tenantBoards = await prisma.tenantBoard.findMany({
      select: { tenantId: true, board: true },
      orderBy: { board: 'asc' },
    });
    const boardsOf = new Map<string, string[]>();
    for (const row of tenantBoards) {
      boardsOf.set(row.tenantId, [...(boardsOf.get(row.tenantId) ?? []), row.board]);
    }

    const byTenant = new Map<string, Record<string, number>>();
    for (const row of roleCounts) {
      const entry = byTenant.get(row.tenantId) ?? {};
      entry[row.role] = row._count._all;
      byTenant.set(row.tenantId, entry);
    }

    ok(
      res,
      tenants.map((tenant) => ({
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        type: tenant.type,
        status: tenant.status,
        signupPolicy: tenant.signupPolicy,
        boards: boardsOf.get(tenant.id) ?? [],
        academicYear: tenant.currentAcademicYear,
        createdAt: tenant.createdAt,
        classroomCount: tenant._count.classrooms,
        memberCount: tenant._count.memberships,
        roleCounts: byTenant.get(tenant.id) ?? {},
      })),
    );
  }),
);

/** GET /api/v1/platform/tenants/:tenantId */
platformRouter.get(
  '/tenants/:tenantId',
  asyncHandler(async (req, res) => {
    const tenant = await prisma.tenant.findUnique({
      where: { id: param(req, 'tenantId') },
      select: {
        id: true,
        name: true,
        slug: true,
        type: true,
        status: true,
        signupPolicy: true,
        teachersMayCreateStudents: true,
        teachersMayResetStudents: true,
        studentsMayEditOwnName: true,
        logoUrl: true,
        themeColor: true,
        createdAt: true,
        // What CWY set it up to teach — the edit panel's board ticks.
        boards: { select: { board: true }, orderBy: { board: 'asc' } },
      },
    });
    if (!tenant) return fail(res, 404, 'Not found');

    // Staff only, and only their names and roles — the people a platform
    // operator may need to contact about the account. Never students.
    const staff = await prisma.tenantMembership.findMany({
      where: { tenantId: tenant.id, role: { in: ['SCHOOL_ADMIN', 'TEACHER', 'COUNSELLOR'] } },
      orderBy: { joinedAt: 'asc' },
      select: {
        id: true,
        role: true,
        status: true,
        joinedAt: true,
        user: { select: { id: true, name: true, email: true } },
      },
    });

    ok(res, { ...tenant, boards: tenant.boards.map((row) => row.board), staff });
  }),
);

/**
 * POST /api/v1/platform/tenants — create a school and its first admin.
 *
 * Both in one call: see createTenantWithAdmin for why a tenant must never exist
 * without an administrator.
 */
platformRouter.post(
  '/tenants',
  requirePlatformRole('PLATFORM_ADMIN', 'PLATFORM_SUPER_ADMIN'),
  rateLimit({ windowMs: 60_000, max: 10, label: 'create-tenant', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = createTenantBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid school details.');
    }

    try {
      const created = await createTenantWithAdmin({
        actor: { userId: req.user!.id, requestId: req.headers['x-request-id'] as string },
        ...parsed.data,
      });
      // The admin's temporary password is returned ONCE, here, and never stored
      // in plaintext. The console shows it and tells the operator to pass it on.
      ok(res, created, 201);
    } catch (err) {
      if (err instanceof ProvisioningError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

/**
 * PATCH /api/v1/platform/tenants/:tenantId
 *
 * A school's settings, and — super admin only — its boards. Boards go through
 * `setTenantBoards`, the one writer of `TenantBoard`: an added board brings its
 * whole curriculum for the active year, and a board still running live classes
 * is refused with a sentence rather than orphaning them. Settings and boards
 * are written in one transaction, so a refused board change saves nothing.
 */
platformRouter.patch(
  '/tenants/:tenantId',
  asyncHandler(async (req, res) => {
    const parsed = platformUpdateTenantBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid settings.');
    }
    const { boards, ...settings } = parsed.data;

    // What a school may teach is a contract decision, not an operations one.
    if (boards && req.user!.platformRole !== 'PLATFORM_SUPER_ADMIN') {
      return fail(res, 403, 'Only a CWY super admin can change the boards a school teaches.');
    }

    const tenantId = param(req, 'tenantId');
    const existing = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, type: true },
    });
    if (!existing) return fail(res, 404, 'Not found');
    if (boards && existing.type !== 'SCHOOL') {
      return fail(res, 400, 'CWY’s own workspace teaches every board; only a school has boards.');
    }

    let tenant: { id: string; name: string; slug: string; signupPolicy: string };
    let change: { added: string[]; removed: string[] } | null;
    try {
      ({ tenant, change } = await prisma.$transaction(
        async (tx) => {
          const row = await tx.tenant.update({
            where: { id: tenantId },
            data: settings,
            select: { id: true, name: true, slug: true, signupPolicy: true },
          });
          const boardChange = boards ? await setTenantBoards(tx, tenantId, boards) : null;
          return { tenant: row, change: boardChange };
        },
        // A new board offers its whole active-year curriculum in the same
        // transaction — more than the 5s default on a large tree.
        { timeout: 30_000 },
      ));
    } catch (err) {
      if (err instanceof TenantBoardError) return fail(res, err.status, err.message);
      throw err;
    }

    await writeAudit({
      action: 'TENANT_UPDATED',
      tenantId,
      actorUserId: req.user!.id,
      targetResourceId: tenantId,
      metadata: {
        fields: Object.keys(parsed.data),
        ...(change ? { boardsAdded: change.added, boardsRemoved: change.removed } : {}),
      },
    });

    ok(res, {
      ...tenant,
      boards: (
        await prisma.tenantBoard.findMany({
          where: { tenantId },
          select: { board: true },
          orderBy: { board: 'asc' },
        })
      ).map((row) => row.board),
    });
  }),
);

/**
 * POST /api/v1/platform/tenants/:tenantId/admin — change who administers a school.
 *
 * Not an edit of an email STRING, and the distinction matters. A `User` is one
 * person across every workspace, so rewriting their address would silently rename
 * an identity that may also be a teacher at another school and may already have
 * signed in. Instead this points the school at a different administrator:
 *
 *   - an existing CWY account is ATTACHED as SCHOOL_ADMIN, so a person who works
 *     at two schools stays one person with two memberships;
 *   - a new address gets a new account and a temporary password shown once;
 *   - the previous admin's membership is SUSPENDED, not deleted, so the change is
 *     reversible and the audit trail keeps naming them.
 *
 * This is what fixes the case it was asked for — a typo in the address at
 * provisioning time — without pretending an account can be renamed safely.
 */
platformRouter.post(
  '/tenants/:tenantId/admin',
  requirePlatformRole('PLATFORM_ADMIN', 'PLATFORM_SUPER_ADMIN'),
  rateLimit({ windowMs: 60_000, max: 10, label: 'change-tenant-admin', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = createPlatformAdminBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Enter a valid name and email.');

    const tenantId = param(req, 'tenantId');
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, type: true },
    });
    if (!tenant) return fail(res, 404, 'Not found');
    // The first-party workspace has no "school admin" to swap; its staff are
    // managed from the platform staff screen.
    if (tenant.type !== 'SCHOOL') return fail(res, 400, 'That workspace is not a school.');

    const email = parsed.data.email.trim().toLowerCase();

    const previous = await prisma.tenantMembership.findMany({
      where: { tenantId, role: 'SCHOOL_ADMIN', status: 'ACTIVE' },
      select: { id: true, userId: true, user: { select: { email: true } } },
    });

    try {
      const created = await createStaff({
        tenantId,
        actor: { userId: req.user!.id, requestId: req.headers['x-request-id'] as string },
        email,
        name: parsed.data.name,
        role: 'SCHOOL_ADMIN',
        // CWY put this admin in, so nobody inside the school can remove them.
        provisionedByPlatform: true,
      });

      // Suspended only AFTER the replacement exists, so the school is never left
      // with no administrator at all — the state `createTenantWithAdmin` refuses
      // to create in the first place.
      const superseded = previous.filter((member) => member.userId !== created.userId);
      for (const member of superseded) {
        await prisma.tenantMembership.update({
          where: { id: member.id },
          data: { status: 'SUSPENDED' },
        });
        await prisma.session.deleteMany({ where: { userId: member.userId } });
        await writeAudit({
          action: 'MEMBERSHIP_STATUS_CHANGED',
          tenantId,
          actorUserId: req.user!.id,
          targetUserId: member.userId,
          targetMembershipId: member.id,
          metadata: { enabled: false, reason: 'superseded-by-new-admin', newAdminEmail: email },
        });
      }

      ok(
        res,
        {
          email,
          temporaryPassword: created.temporaryPassword,
          supersededEmails: superseded.map((member) => member.user.email),
        },
        201,
      );
    } catch (err) {
      if (err instanceof ProvisioningError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

/**
 * POST /api/v1/platform/users/:userId/reset-password
 *
 * The support path for a locked-out administrator — the one case a school cannot
 * resolve for itself, because its only admin cannot reset their own access.
 *
 * Bounded to the accounts a platform operator is actually responsible for:
 *
 *   - a school's staff (SCHOOL_ADMIN, TEACHER, COUNSELLOR) in any tenant;
 *   - CWY's own platform admins.
 *
 * Explicitly NOT students. A student's credential belongs to the school that
 * manages it, and reaching one from here would be precisely the "platform
 * operator is an implicit admin of every school" the authorization model refuses.
 * The bootstrap identity is also excluded: its password comes from the
 * environment, so a reset here would be undone by the next restart.
 */
platformRouter.post(
  '/users/:userId/reset-password',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  rateLimit({ windowMs: 60_000, max: 10, label: 'platform-reset-password', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const userId = param(req, 'userId');
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;

    const target = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isBootstrapAdmin: true,
        platformRole: true,
        memberships: { select: { role: true, tenantId: true } },
      },
    });
    if (!target) return fail(res, 404, 'Not found');
    if (target.isBootstrapAdmin) {
      return fail(res, 403, 'The bootstrap super admin is managed by the environment.');
    }
    if (target.id === req.user!.id) {
      return fail(res, 400, 'Change your own password from settings instead.');
    }

    const isPlatformAdmin = target.platformRole === 'PLATFORM_ADMIN';
    const staffMembership = target.memberships.find((membership) =>
      ['SCHOOL_ADMIN', 'TEACHER', 'COUNSELLOR'].includes(membership.role),
    );
    if (!isPlatformAdmin && !staffMembership) {
      // A student, or someone with no staff standing anywhere. Reported as not
      // found rather than forbidden: whether a given id is a student is not
      // something this surface should confirm.
      return fail(res, 404, 'Not found');
    }

    const result = await resetCredential({
      // Recorded against the workspace the authority concerns, and null for a
      // platform admin who belongs to none.
      tenantId: staffMembership?.tenantId ?? null,
      actor: { userId: req.user!.id, requestId: req.headers['x-request-id'] as string },
      targetUserId: userId,
      reason,
    });

    ok(res, { temporaryPassword: result.temporaryPassword });
  }),
);

/**
 * PATCH /api/v1/platform/tenants/:tenantId/status — suspend or archive.
 *
 * A suspended tenant stops resolving entirely: its URL 404s and every member is
 * locked out. Nothing is deleted — the data stays exactly as it was, which is
 * what makes this reversible and what makes it a billing/compliance lever rather
 * than a destructive one.
 */
platformRouter.patch(
  '/tenants/:tenantId/status',
  requirePlatformRole('PLATFORM_ADMIN', 'PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const parsed = tenantStatusBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid status.');

    const tenantId = param(req, 'tenantId');
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, type: true, slug: true },
    });
    if (!tenant) return fail(res, 404, 'Not found');

    // Suspending the first-party tenant would lock every B2C student out of the
    // product and leave no URL that resolves. It is not a school and has no
    // billing relationship to suspend.
    if (tenant.type === 'FIRST_PARTY' && parsed.data.status !== 'ACTIVE') {
      return fail(res, 400, 'The first-party workspace cannot be suspended.');
    }

    await prisma.tenant.update({
      where: { id: tenantId },
      data: { status: parsed.data.status },
    });

    // Suspension has to take effect NOW, not when sessions happen to expire.
    // Every guard requires an ACTIVE tenant, but an already-issued session would
    // otherwise keep working against cached context for up to five minutes.
    let revoked = 0;
    if (parsed.data.status !== 'ACTIVE') {
      const members = await prisma.tenantMembership.findMany({
        where: { tenantId },
        select: { userId: true },
      });
      const result = await prisma.session.deleteMany({
        where: { userId: { in: members.map((m) => m.userId) } },
      });
      revoked = result.count;
    }

    await writeAudit({
      action: parsed.data.status === 'ARCHIVED' ? 'TENANT_ARCHIVED' : 'TENANT_SUSPENDED',
      tenantId,
      actorUserId: req.user!.id,
      targetResourceId: tenantId,
      metadata: {
        status: parsed.data.status,
        reason: parsed.data.reason?.slice(0, 500) ?? null,
        sessionsRevoked: revoked,
      },
    });

    logger.warn('Tenant status changed', {
      tenantId,
      slug: tenant.slug,
      status: parsed.data.status,
      sessionsRevoked: revoked,
    });
    ok(res, { status: parsed.data.status, sessionsRevoked: revoked });
  }),
);

// ── Platform staff ──────────────────────────────────────────────────────────

/**
 * Everyone CWY employs, in one list.
 *
 * Two different kinds of record, deliberately merged for the console: platform
 * operators (a `User.platformRole`, no membership anywhere) and the first-party
 * tenant's own teaching staff (a `TenantMembership` in the `cwy` workspace, no
 * platform authority). They are presented together because "who works here" is
 * one question, and kept distinct in the payload because disabling them, and what
 * they can reach, are not the same operation.
 *
 * Students are absent by construction: this reads STAFF memberships only, so the
 * first-party roster never appears in a console for managing employees.
 */
async function readPlatformStaff() {
  const firstParty = await findFirstPartyTenant();

  const [operators, teaching] = await Promise.all([
    prisma.user.findMany({
      where: { platformRole: { in: ['PLATFORM_ADMIN', 'PLATFORM_SUPER_ADMIN'] } },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        name: true,
        email: true,
        platformRole: true,
        isBootstrapAdmin: true,
        banned: true,
        createdAt: true,
      },
    }),
    firstParty
      ? prisma.tenantMembership.findMany({
          where: {
            tenantId: firstParty.id,
            role: { in: ['TEACHER', 'COUNSELLOR'] },
            // Removed teachers drop off the list, as on a school's.
            status: { not: 'LEFT' },
          },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            role: true,
            status: true,
            createdAt: true,
            user: { select: { id: true, name: true, email: true, banned: true } },
            classroomScope: { select: { subject: { select: { name: true } } } },
          },
        })
      : Promise.resolve([]),
  ]);

  return [
    ...operators.map((operator) => ({
      kind: 'PLATFORM' as const,
      userId: operator.id,
      membershipId: null,
      name: operator.name,
      email: operator.email,
      role: operator.platformRole,
      isBootstrapAdmin: operator.isBootstrapAdmin,
      enabled: !operator.banned,
      subjects: [] as string[],
      createdAt: operator.createdAt,
    })),
    ...teaching.map((member) => ({
      kind: 'TENANT' as const,
      userId: member.user.id,
      membershipId: member.id,
      name: member.user.name,
      email: member.user.email,
      role: member.role,
      isBootstrapAdmin: false,
      enabled: member.status === 'ACTIVE' && !member.user.banned,
      subjects: [...new Set(member.classroomScope.map((a) => a.subject.name))],
      createdAt: member.createdAt,
    })),
  ];
}

/** GET /api/v1/platform/staff */
platformRouter.get(
  '/staff',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (_req, res) => {
    ok(res, await readPlatformStaff());
  }),
);

/**
 * POST /api/v1/platform/staff — add a platform operator or a first-party teacher.
 *
 * The role decides which of two very different things happens, and neither path
 * is a special case of the other:
 *
 *  - PLATFORM_ADMIN sets a `platformRole` on the user and gives them NO
 *    membership. That absence is the authorization model: an operator manages
 *    tenants, which is not an action inside one.
 *  - TEACHER creates a membership in the first-party tenant through the SAME
 *    `createStaff` the school console uses. Reusing it is what keeps a CWY
 *    teacher and a school teacher the same kind of record — self-managed
 *    credential, temporary password, `mustChangePassword`, audit event.
 *
 * COUNSELLOR is not accepted here: `PLATFORM_STAFF_ROLES` no longer offers it,
 * because the role has no console yet. The reads below still handle existing
 * counsellor memberships.
 *
 * Until now there was no path to the second at all. A first-party teacher existed
 * only because `seed-users.ts` wrote the membership row directly: creating one
 * needs `create:staff`, which comes from a SCHOOL_ADMIN membership in `cwy`, and
 * nobody holds one — a platform operator deliberately least of all.
 */
platformRouter.post(
  '/staff',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  rateLimit({ windowMs: 60_000, max: 10, label: 'create-platform-staff', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = createPlatformStaffBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Enter a valid name and email.');
    }
    const { role, name } = parsed.data;
    const email = parsed.data.email.trim().toLowerCase();

    if (role === 'PLATFORM_ADMIN') {
      const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (existing) return fail(res, 409, 'That email address already has an account.');

      const temporaryPassword = generateTemporaryPassword();
      await auth.api.signUpEmail({ body: { email, password: temporaryPassword, name } });

      const created = await prisma.user.update({
        where: { email },
        data: {
          platformRole: 'PLATFORM_ADMIN',
          emailVerified: true,
          mustChangePassword: true,
          onboardedAt: new Date(),
        },
        select: { id: true, name: true, email: true, platformRole: true },
      });

      await writeAudit({
        action: 'MEMBERSHIP_ROLE_CHANGED',
        actorUserId: req.user!.id,
        targetUserId: created.id,
        metadata: { platformRole: 'PLATFORM_ADMIN', createdBy: 'platform-console' },
      });

      return ok(res, { ...created, role: 'PLATFORM_ADMIN', temporaryPassword }, 201);
    }

    // A teaching role, which means a membership — and therefore a workspace to
    // hold it. The first-party tenant is seeded and reconciled on startup, so its
    // absence is a broken deployment rather than a caller error.
    const firstParty = await findFirstPartyTenant();
    if (!firstParty) {
      logger.error('First-party tenant missing; cannot create first-party staff.');
      return fail(res, 500, 'Something went wrong. Please try again.');
    }

    try {
      const created = await createStaff({
        tenantId: firstParty.id,
        // A platform operator holds no membership, so there is no
        // `actorMembershipId` to record — the audit event carries the user id.
        actor: { userId: req.user!.id, requestId: req.headers['x-request-id'] as string },
        email,
        name,
        role,
      });
      ok(res, { id: created.userId, name, email, role, ...created }, 201);
    } catch (err) {
      if (err instanceof ProvisioningError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

/**
 * PATCH /api/v1/platform/staff/:userId/status — enable or disable one person.
 *
 * One verb, two mechanisms, chosen by what the target is. Banning a first-party
 * teacher would lock them out of every workspace including any school that also
 * employs them, so a teaching role is suspended at the membership instead — the
 * same thing a school admin does to their own staff.
 *
 * The bootstrap identity is untouchable: it is reconciled from the environment on
 * every startup, so a ban applied here would be silently undone by the next
 * restart — and could lock out the only account able to undo it in the meantime.
 */
platformRouter.patch(
  '/staff/:userId/status',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const parsed = platformStaffStatusBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid status.');
    const { enabled } = parsed.data;
    const userId = param(req, 'userId');

    const target = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isBootstrapAdmin: true, platformRole: true },
    });
    if (!target) return fail(res, 404, 'Not found');
    if (target.isBootstrapAdmin) {
      return fail(res, 403, 'The bootstrap super admin is managed by the environment.');
    }
    if (target.id === req.user!.id) {
      return fail(res, 400, 'You cannot disable your own account.');
    }

    if (target.platformRole !== 'USER') {
      await prisma.user.update({
        where: { id: userId },
        data: {
          banned: !enabled,
          banReason: enabled ? null : 'Disabled by a platform super admin',
        },
      });
      // Revoked on disable so the change takes effect now rather than whenever
      // their cookie happens to expire.
      if (!enabled) await prisma.session.deleteMany({ where: { userId } });

      await writeAudit({
        action: 'MEMBERSHIP_STATUS_CHANGED',
        actorUserId: req.user!.id,
        targetUserId: userId,
        metadata: { enabled, scope: 'platform' },
      });

      return ok(res, { enabled });
    }

    const firstParty = await findFirstPartyTenant();
    if (!firstParty) return fail(res, 404, 'Not found');

    const membership = await prisma.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId: firstParty.id, userId } },
      select: { id: true, role: true },
    });
    // Re-loaded WITH the tenant, so a user id from anywhere else is simply not
    // found rather than acted upon.
    if (!membership || !['TEACHER', 'COUNSELLOR'].includes(membership.role)) {
      return fail(res, 404, 'Not found');
    }

    await prisma.tenantMembership.update({
      where: { id: membership.id },
      data: {
        status: enabled ? 'ACTIVE' : 'SUSPENDED',
        leftAt: null,
      },
    });
    if (!enabled) await prisma.session.deleteMany({ where: { userId } });

    await writeAudit({
      action: 'MEMBERSHIP_STATUS_CHANGED',
      tenantId: firstParty.id,
      actorUserId: req.user!.id,
      targetUserId: userId,
      targetMembershipId: membership.id,
      metadata: { enabled, scope: 'first-party-tenant', role: membership.role },
    });

    ok(res, { enabled });
  }),
);

/**
 * DELETE /api/v1/platform/staff/:userId — remove one of CWY's own teachers.
 *
 * Teaching staff only: their membership in the first-party workspace ends
 * through the same `removeStaffMember` a school's console uses, so they give up
 * their classes and leave the list, while their account — which may also
 * belong to a school — is untouched. An operator holds no membership to end;
 * Disable is what takes one out of the console.
 */
platformRouter.delete(
  '/staff/:userId',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const userId = param(req, 'userId');
    if (userId === req.user!.id) return fail(res, 400, 'You cannot remove yourself.');

    const firstParty = await findFirstPartyTenant();
    if (!firstParty) return fail(res, 404, 'Not found');

    // Re-loaded WITH the tenant, so a user id from anywhere else is not found.
    const membership = await prisma.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId: firstParty.id, userId } },
      select: { id: true, role: true, status: true },
    });
    if (
      !membership ||
      membership.status === 'LEFT' ||
      !['TEACHER', 'COUNSELLOR'].includes(membership.role)
    ) {
      return fail(res, 404, 'Not found');
    }

    const { releasedScopeRows } = await prisma.$transaction((tx) =>
      removeStaffMember(tx, { tenantId: firstParty.id, membershipId: membership.id }),
    );
    await prisma.session.deleteMany({ where: { userId } });

    await writeAudit({
      action: 'MEMBERSHIP_STATUS_CHANGED',
      tenantId: firstParty.id,
      actorUserId: req.user!.id,
      targetUserId: userId,
      targetMembershipId: membership.id,
      metadata: {
        event: 'STAFF_REMOVED',
        scope: 'first-party-tenant',
        role: membership.role,
        from: membership.status,
        status: 'LEFT',
        releasedScopeRows,
      },
    });

    ok(res, { removed: true });
  }),
);

// ── First-party classrooms ──────────────────────────────────────────────────

/**
 * CWY's own classes, and who teaches them.
 *
 * The first-party workspace has students and teachers exactly as a school does,
 * so it needs the same answer to "who teaches what": a teacher reaches a class,
 * and therefore its papers and its results, by holding a subject IN it. Without
 * these routes a first-party teacher could be created (POST /platform/staff) and
 * then never given anything to teach — `create:staff` exists at the platform
 * level, `manage:classrooms` does not, and nobody holds a SCHOOL_ADMIN
 * membership in `cwy` to hold it.
 *
 * Not a support action and not an exception to rule 2: this is CWY's OWN
 * workspace, resolved server-side from `findFirstPartyTenant()` and never from
 * anything the caller sends. A school's classrooms remain unreachable from here
 * — there is no route on this router that takes a tenant id for this.
 *
 * The rules themselves live in `@cwy/core` and are shared verbatim with the
 * school console, so a scope that is illegal there is illegal here.
 */

/** The first-party tenant, or a 500 — it is reconciled on boot, so its absence is a broken deployment. */
async function firstPartyOr500(res: Response): Promise<string | null> {
  const firstParty = await findFirstPartyTenant();
  if (!firstParty) {
    logger.error('First-party tenant missing; cannot administer its classrooms.');
    fail(res, 500, 'Something went wrong. Please try again.');
    return null;
  }
  return firstParty.id;
}

/** GET /api/v1/platform/classrooms */
platformRouter.get(
  '/classrooms',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (_req, res) => {
    const tenantId = await firstPartyOr500(res);
    if (!tenantId) return;
    ok(res, await listClassrooms({ tenantId }));
  }),
);

/**
 * GET /api/v1/platform/cohorts — the board·grade pairs the first-party workspace
 * runs, which is what the class form is populated from.
 */
platformRouter.get(
  '/cohorts',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (_req, res) => {
    const tenantId = await firstPartyOr500(res);
    if (!tenantId) return;
    ok(res, await listOfferedCohorts(tenantId));
  }),
);

/**
 * POST /api/v1/platform/classrooms
 *
 * Board and grade only. CWY's own students are one cohort per board·grade rather
 * than a school's parallel sections, so a section here would be a division of
 * nothing — the contract still allows one, and the console does not offer it.
 */
platformRouter.post(
  '/classrooms',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const parsed = createClassroomBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid class details.');
    }
    const tenantId = await firstPartyOr500(res);
    if (!tenantId) return;

    try {
      const classroom = await createClassroom({
        tenantId,
        board: parsed.data.board,
        grade: parsed.data.grade,
        section: parsed.data.section ?? null,
      });

      await writeAudit({
        action: 'CLASSROOM_CREATED',
        tenantId,
        // A platform operator holds no membership, so there is no
        // `actorMembershipId` to record — the audit event carries the user id.
        actorUserId: req.user!.id,
        targetResourceId: classroom.id,
        metadata: { code: classroom.code, createdBy: 'platform-console' },
      });

      ok(res, classroom, 201);
    } catch (err) {
      if (err instanceof ClassroomError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

/** PUT /api/v1/platform/classrooms/:classroomId/teachers */
platformRouter.put(
  '/classrooms/:classroomId/teachers',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const parsed = classroomTeacherScopeBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid assignment.');

    const tenantId = await firstPartyOr500(res);
    if (!tenantId) return;
    const classroomId = param(req, 'classroomId');

    try {
      const result = await replaceClassroomTeacherScope({
        tenantId,
        classroomId,
        scopes: parsed.data.scopes,
      });

      await writeAudit({
        action: 'CLASSROOM_ASSIGNED',
        tenantId,
        actorUserId: req.user!.id,
        targetResourceId: classroomId,
        metadata: { ...result, assignedBy: 'platform-console' },
      });

      ok(res, { scopeCount: result.scopeCount, rejected: result.rejected });
    } catch (err) {
      if (err instanceof ClassroomError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);
