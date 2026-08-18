import { Router } from 'express';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import {
  createPlatformAdminBody,
  createTenantBody,
  tenantStatusBody,
  updateTenantBody,
} from '@cwy/config/contracts';
import { generateTemporaryPassword, writeAudit } from '@cwy/core';
import { auth } from '../auth';
import {
  requireAuth,
  requirePlatformOperator,
  requirePlatformRole,
} from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';
import { ProvisioningError, createTenantWithAdmin } from '../lib/provisioning';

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

    ok(res, { ...tenant, staff });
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

/** PATCH /api/v1/platform/tenants/:tenantId */
platformRouter.patch(
  '/tenants/:tenantId',
  asyncHandler(async (req, res) => {
    const parsed = updateTenantBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid settings.');

    const tenantId = param(req, 'tenantId');
    const existing = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });
    if (!existing) return fail(res, 404, 'Not found');

    const tenant = await prisma.tenant.update({
      where: { id: tenantId },
      data: parsed.data,
      select: { id: true, name: true, slug: true, signupPolicy: true },
    });

    await writeAudit({
      action: 'TENANT_UPDATED',
      tenantId,
      actorUserId: req.user!.id,
      targetResourceId: tenantId,
      metadata: { fields: Object.keys(parsed.data) },
    });

    ok(res, tenant);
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

/** GET /api/v1/platform/admins */
platformRouter.get(
  '/admins',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (_req, res) => {
    const admins = await prisma.user.findMany({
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
    });
    ok(res, admins);
  }),
);

/**
 * POST /api/v1/platform/admins — create a database-managed platform admin.
 *
 * Only a super admin may do this, and it can only ever create PLATFORM_ADMIN.
 * There is exactly one super admin and it comes from the environment; a UI that
 * could mint another would defeat the point of keeping that secret out of the
 * database.
 */
platformRouter.post(
  '/admins',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  rateLimit({ windowMs: 60_000, max: 5, label: 'create-platform-admin', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = createPlatformAdminBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Enter a valid name and email.');

    const email = parsed.data.email.trim().toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) return fail(res, 409, 'That email address already has an account.');

    const temporaryPassword = generateTemporaryPassword();
    await auth.api.signUpEmail({
      body: { email, password: temporaryPassword, name: parsed.data.name },
    });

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

    ok(res, { ...created, temporaryPassword }, 201);
  }),
);

/**
 * PATCH /api/v1/platform/admins/:userId/status — enable or disable an admin.
 *
 * The bootstrap identity is untouchable here: it is reconciled from the
 * environment on every startup, so a ban applied through the UI would be silently
 * undone by the next restart — and worse, could lock out the only account able
 * to undo it in the meantime.
 */
platformRouter.patch(
  '/admins/:userId/status',
  requirePlatformRole('PLATFORM_SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const userId = param(req, 'userId');
    const banned = req.body?.banned === true;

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

    await prisma.user.update({
      where: { id: userId },
      data: { banned, banReason: banned ? 'Disabled by a platform super admin' : null },
    });
    if (banned) await prisma.session.deleteMany({ where: { userId } });

    await writeAudit({
      action: 'MEMBERSHIP_STATUS_CHANGED',
      actorUserId: req.user!.id,
      targetUserId: userId,
      metadata: { banned, scope: 'platform' },
    });

    ok(res, { banned });
  }),
);
