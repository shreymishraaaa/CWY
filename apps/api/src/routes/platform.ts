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
  replaceClassroomTeacherScope,
  writeAudit,
} from '@cwy/core';
import { enqueueSchoolCreatedMail } from '@cwy/utilities';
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

export const platformRouter: Router = Router();

platformRouter.use(requireAuth, requirePlatformOperator);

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
        currentAcademicYear: { select: { id: true, label: true } },
        _count: { select: { memberships: true, classrooms: true } },
      },
    });

    const roleCounts = await prisma.tenantMembership.groupBy({
      by: ['tenantId', 'role'],
      where: { status: 'ACTIVE' },
      _count: { _all: true },
    });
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
        logoUrl: true,
        themeColor: true,
        createdAt: true,
        boards: { select: { board: true }, orderBy: { board: 'asc' } },
      },
    });
    if (!tenant) return fail(res, 404, 'Not found');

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
      await enqueueSchoolCreatedMail({ tenantId: created.tenantId }).catch((err) =>
        logger.warn('School-created alert could not be queued', {
          tenantId: created.tenantId,
          err: (err as Error).message,
        }),
      );
      ok(res, created, 201);
    } catch (err) {
      if (err instanceof ProvisioningError) return fail(res, err.status, err.message);
      throw err;
    }
  }),
);

platformRouter.patch(
  '/tenants/:tenantId',
  asyncHandler(async (req, res) => {
    const parsed = platformUpdateTenantBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid settings.');
    }
    const { boards, ...settings } = parsed.data;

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
        provisionedByPlatform: true,
      });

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
      return fail(res, 404, 'Not found');
    }

    const result = await resetCredential({
      tenantId: staffMembership?.tenantId ?? null,
      actor: { userId: req.user!.id, requestId: req.headers['x-request-id'] as string },
      targetUserId: userId,
      reason,
    });

    ok(res, { temporaryPassword: result.temporaryPassword });
  }),
);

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

    if (tenant.type === 'FIRST_PARTY' && parsed.data.status !== 'ACTIVE') {
      return fail(res, 400, 'The first-party workspace cannot be suspended.');
    }

    await prisma.tenant.update({
      where: { id: tenantId },
      data: { status: parsed.data.status },
    });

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
          where: { tenantId: firstParty.id, role: { in: ['TEACHER', 'COUNSELLOR'] } },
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

platformRouter.get(
  '/staff',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (_req, res) => {
    ok(res, await readPlatformStaff());
  }),
);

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

    const firstParty = await findFirstPartyTenant();
    if (!firstParty) {
      logger.error('First-party tenant missing; cannot create first-party staff.');
      return fail(res, 500, 'Something went wrong. Please try again.');
    }

    try {
      const created = await createStaff({
        tenantId: firstParty.id,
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

async function firstPartyOr500(res: Response): Promise<string | null> {
  const firstParty = await findFirstPartyTenant();
  if (!firstParty) {
    logger.error('First-party tenant missing; cannot administer its classrooms.');
    fail(res, 500, 'Something went wrong. Please try again.');
    return null;
  }
  return firstParty.id;
}

platformRouter.get(
  '/classrooms',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (_req, res) => {
    const tenantId = await firstPartyOr500(res);
    if (!tenantId) return;
    ok(res, await listClassrooms({ tenantId }));
  }),
);

platformRouter.get(
  '/cohorts',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (_req, res) => {
    const tenantId = await firstPartyOr500(res);
    if (!tenantId) return;
    ok(res, await listOfferedCohorts(tenantId));
  }),
);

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
