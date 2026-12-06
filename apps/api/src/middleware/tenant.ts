import type { NextFunction, Request, Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import {
  env,
  logger,
  PRIMARY_HOST,
  tenantSlugFromHostname,
  TENANT_HINT_HEADER,
  LEVEL_CODE_RE,
  type Board,
  type Grade,
  type PlatformRole,
} from '@cwy/config';
import { prisma } from '@cwy/db';
import {
  can,
  findFirstPartyTenant,
  findMembership,
  findTenantByHostname,
  findTenantBySlug,
  isPlatformOperator,
  type Capability,
  type CapabilityContext,
  type ResolvedMembership,
  type ResolvedTenant,
  writeAudit,
} from '@cwy/core';
import { auth } from '../auth';
import { fail } from '../lib/envelope';

export interface AuthUser {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  platformRole: PlatformRole;
  mustChangePassword: boolean;
  credentialMode: 'SELF_MANAGED' | 'TENANT_MANAGED';
  credentialManagerTenantId: string | null;
  isBootstrapAdmin: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      tenant?: ResolvedTenant;
      membership?: ResolvedMembership;
      supportAccess?: boolean;
    }
  }
}

async function resolveUser(req: Request): Promise<AuthUser | null> {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session?.user) return null;

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      email: true,
      emailVerified: true,
      name: true,
      platformRole: true,
      mustChangePassword: true,
      credentialMode: true,
      credentialManagerTenantId: true,
      isBootstrapAdmin: true,
      banned: true,
    },
  });
  if (!user || user.banned) return null;

  return {
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerified,
    name: user.name ?? null,
    platformRole: user.platformRole as PlatformRole,
    mustChangePassword: user.mustChangePassword,
    credentialMode: user.credentialMode as AuthUser['credentialMode'],
    credentialManagerTenantId: user.credentialManagerTenantId,
    isBootstrapAdmin: user.isBootstrapAdmin,
  };
}

function hostnameOf(req: Request): string {
  return (req.headers.host ?? '').split(':')[0]!.toLowerCase();
}

const API_HOSTNAME = new URL(env.BETTER_AUTH_URL).hostname.toLowerCase();

function slugFromHostname(hostname: string): string | null {
  if (hostname === API_HOSTNAME) return null;
  return tenantSlugFromHostname(hostname, PRIMARY_HOST);
}

export async function resolveTenant(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const hostname = hostnameOf(req);
    const headerSlug = (req.headers[TENANT_HINT_HEADER] as string | undefined)
      ?.trim()
      .toLowerCase();

    const byHostname = await findTenantByHostname(hostname);
    const hostSlug = byHostname ? byHostname.slug : slugFromHostname(hostname);

    if (hostSlug && headerSlug && hostSlug !== headerSlug) {
      logger.warn('Conflicting tenant hints', { hostSlug, headerSlug, path: req.path });
      fail(res, 400, 'Conflicting tenant context.');
      return;
    }

    const slug = hostSlug ?? headerSlug ?? null;

    const tenant = slug ? await findTenantBySlug(slug) : await findFirstPartyTenant();

    if (slug && !tenant) {
      fail(res, 404, 'Not found');
      return;
    }

    if (tenant) req.tenant = tenant;
    next();
  } catch (err) {
    logger.error('Tenant resolution failed', { err: (err as Error).message });
    fail(res, 500, 'Could not resolve workspace.');
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await resolveUser(req);
    if (!user) {
      fail(res, 401, 'Unauthorized');
      return;
    }
    req.user = user;
    next();
  } catch (err) {
    logger.warn('Session resolution failed', { err: (err as Error).message });
    fail(res, 401, 'Unauthorized');
  }
}

async function ensureFirstPartyMembership(
  tenant: ResolvedTenant,
  user: AuthUser,
): Promise<boolean> {
  if (tenant.type !== 'FIRST_PARTY') return false;
  if (user.credentialMode !== 'SELF_MANAGED') return false;
  if (user.platformRole !== 'USER') return false;

  const existing = await prisma.tenantMembership.count({ where: { userId: user.id } });
  if (existing > 0) return false;

  await prisma.tenantMembership.upsert({
    where: { tenantId_userId: { tenantId: tenant.id, userId: user.id } },
    create: { tenantId: tenant.id, userId: user.id, role: 'STUDENT', status: 'ACTIVE' },
    update: {},
  });
  logger.info('First-party membership created for new sign-up', { userId: user.id });
  return true;
}

export async function requireTenantContext(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const user = req.user;
  const tenant = req.tenant;
  if (!user) {
    fail(res, 401, 'Unauthorized');
    return;
  }
  if (!tenant) {
    fail(res, 400, 'No workspace selected.');
    return;
  }

  let membership = await findMembership(tenant.id, user.id);

  if (!membership && (await ensureFirstPartyMembership(tenant, user))) {
    membership = await findMembership(tenant.id, user.id);
  }

  if (!membership || membership.status !== 'ACTIVE') {
    logger.warn('Tenant membership check failed', {
      userId: user.id,
      tenantId: tenant.id,
      status: membership?.status ?? 'none',
    });
    fail(res, 403, 'Forbidden');
    return;
  }

  if (user.mustChangePassword) {
    fail(res, 403, 'Please choose a new password to continue.');
    return;
  }

  req.membership = membership;
  next();
}

const SUPPORT_SESSION_MS = 30 * 60_000;

export async function requireTenantContextOrSupport(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const user = req.user;
  const tenant = req.tenant;
  const supportable = user?.platformRole === 'PLATFORM_SUPER_ADMIN' && tenant?.type === 'SCHOOL';
  if (!supportable) return requireTenantContext(req, res, next);

  const membership = await findMembership(tenant.id, user.id);
  if (membership?.status === 'ACTIVE') return requireTenantContext(req, res, next);
  if (user.mustChangePassword) {
    fail(res, 403, 'Please choose a new password to continue.');
    return;
  }

  req.supportAccess = true;

  const since = new Date(Date.now() - SUPPORT_SESSION_MS);
  const open = await prisma.tenantAuditLog.findFirst({
    where: {
      tenantId: tenant.id,
      actorUserId: user.id,
      action: 'SUPPORT_ACCESS',
      createdAt: { gte: since },
    },
    select: { id: true },
  });
  if (!open) {
    await writeAudit({
      action: 'SUPPORT_ACCESS',
      tenantId: tenant.id,
      actorUserId: user.id,
      metadata: { method: req.method, path: req.path },
      requestId: (req.headers['x-request-id'] as string | undefined) ?? null,
    });
    logger.warn('Platform support access opened', { tenantId: tenant.id, userId: user.id });
  }
  next();
}

export function capabilityContext(req: Request): CapabilityContext {
  return {
    platformRole: req.user?.platformRole ?? 'USER',
    membershipRole: req.membership?.role ?? null,
    membershipActive: req.membership?.status === 'ACTIVE',
    tenantType: req.tenant?.type,
    tenantPolicy: req.tenant
      ? {
          teachersMayCreateStudents: req.tenant.teachersMayCreateStudents,
          teachersMayResetStudents: req.tenant.teachersMayResetStudents,
        }
      : undefined,
    supportAccess: req.supportAccess === true,
  };
}

export function requireCapability(capability: Capability) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      fail(res, 401, 'Unauthorized');
      return;
    }
    if (!can(capabilityContext(req), capability)) {
      logger.warn('Capability check failed', {
        userId: req.user.id,
        tenantId: req.tenant?.id,
        capability,
        membershipRole: req.membership?.role ?? null,
      });
      fail(res, 403, 'Forbidden');
      return;
    }
    next();
  };
}

export function requirePlatformRole(...allowed: PlatformRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) {
      fail(res, 401, 'Unauthorized');
      return;
    }
    if (!allowed.includes(user.platformRole)) {
      logger.warn('Platform role check failed', {
        userId: user.id,
        platformRole: user.platformRole,
        allowed,
      });
      fail(res, 403, 'Forbidden');
      return;
    }
    next();
  };
}

export function requirePlatformOperator(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    fail(res, 401, 'Unauthorized');
    return;
  }
  if (!isPlatformOperator(req.user.platformRole)) {
    fail(res, 403, 'Forbidden');
    return;
  }
  next();
}

export function requireVerified(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    fail(res, 401, 'Unauthorized');
    return;
  }
  if (req.user.credentialMode === 'TENANT_MANAGED') {
    next();
    return;
  }
  if (!req.user.emailVerified) {
    fail(res, 403, 'Please confirm your email address to continue.');
    return;
  }
  next();
}

export function scopeFor(
  req: Request,
  query: { board?: unknown; grade?: unknown } = {},
): { board: Board; grade: Grade } | null {
  const membership = req.membership;
  if (!membership) return null;

  if (membership.role === 'STUDENT') {
    if (!membership.board || !membership.grade) return null;
    return { board: membership.board, grade: membership.grade };
  }

  const board = String(query.board ?? '');
  const grade = String(query.grade ?? '');
  if (!LEVEL_CODE_RE.test(board) || !LEVEL_CODE_RE.test(grade)) return null;
  return { board, grade };
}
