/**
 * Tenant resolution and the request context every guard reads.
 *
 * ONE implementation, deliberately. `domain.com/school/acme`,
 * `acme.domain.com` and an `X-CWY-Tenant-Slug` header are aliases: they must
 * resolve to the same `Tenant.id` and enforce the same authorization. They only
 * do that if they all funnel through here rather than each parsing what it
 * happens to need.
 *
 * The load-bearing idea: a URL selects a login surface and a tenant HINT. It
 * never grants a role. Signing in through `/teacher` does not make anyone a
 * teacher — the resolved membership has to say so.
 */

import type { NextFunction, Request, Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import {
  env,
  logger,
  TENANT_HINT_HEADER,
  SURFACE_ROLES,
  type LoginSurface,
  type PlatformRole,
} from '@cwy/config';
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
} from '@cwy/core';
import { auth } from '../auth';
import { fail } from '../lib/envelope';

/**
 * The authenticated caller, as identity only.
 *
 * Note what is NOT here: role, board, grade, school, subject. Those were fields
 * on this interface before tenancy and were read straight from the session,
 * which is what made them global properties of a person. They now live on
 * `req.membership`, resolved per request against the tenant the URL selected.
 */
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
      /** The resolved tenant for this request. Absent on platform-only routes. */
      tenant?: ResolvedTenant;
      /** The caller's membership in `req.tenant`. Absent when they have none. */
      membership?: ResolvedMembership;
      /** Which login surface the URL selected. */
      surface?: LoginSurface;
      /** True only inside an explicit, audited platform support action. */
      supportAccess?: boolean;
    }
  }
}

/** Resolve the Better Auth session for a request, or null. */
async function resolveUser(req: Request): Promise<AuthUser | null> {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session?.user) return null;

  const user = session.user as typeof session.user & {
    platformRole?: string | null;
    mustChangePassword?: boolean | null;
    credentialMode?: string | null;
    credentialManagerTenantId?: string | null;
    isBootstrapAdmin?: boolean | null;
  };

  return {
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerified,
    name: user.name ?? null,
    platformRole: (user.platformRole as PlatformRole) ?? 'USER',
    mustChangePassword: user.mustChangePassword ?? false,
    credentialMode: (user.credentialMode as AuthUser['credentialMode']) ?? 'SELF_MANAGED',
    credentialManagerTenantId: user.credentialManagerTenantId ?? null,
    isBootstrapAdmin: user.isBootstrapAdmin ?? false,
  };
}

/** The hostname of the request, lowercased and without its port. */
function hostnameOf(req: Request): string {
  return (req.headers.host ?? '').split(':')[0]!.toLowerCase();
}

/**
 * The tenant slug implied by the hostname, if any.
 *
 * Handles the platform-controlled `:slug.domain.com` form. Returns null for the
 * primary host itself and for `www`, neither of which is a tenant.
 */
function slugFromHostname(hostname: string): string | null {
  const primary = env.PRIMARY_HOST.toLowerCase();
  if (hostname === primary || hostname === `www.${primary}`) return null;
  if (!hostname.endsWith(`.${primary}`)) return null;
  const label = hostname.slice(0, -(primary.length + 1));
  // Only a single label is a tenant subdomain. `a.b.domain.com` is not.
  return label.includes('.') || label === 'www' ? null : label;
}

/**
 * Resolve the tenant for this request, attaching `req.tenant` when one applies.
 *
 * Resolution order matches docs/MULTI_TENANT_ARCHITECTURE.md. The clause worth
 * reading twice is the conflict check: when the host names one tenant and the
 * header names another, this REJECTS rather than picking a winner. Silently
 * preferring one would turn a bug in the client into a cross-tenant read, and
 * the request that produced it would look completely ordinary in the logs.
 */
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

    // A verified custom domain wins over everything: it IS the tenant's own
    // hostname. Unverified domains never resolve — see findTenantByHostname.
    const byHostname = await findTenantByHostname(hostname);
    const hostSlug = byHostname ? byHostname.slug : slugFromHostname(hostname);

    if (hostSlug && headerSlug && hostSlug !== headerSlug) {
      logger.warn('Conflicting tenant hints', { hostSlug, headerSlug, path: req.path });
      fail(res, 400, 'Conflicting tenant context.');
      return;
    }

    const slug = hostSlug ?? headerSlug ?? null;

    // No hint at all means the root domain, which is the first-party tenant.
    // Deliberately NOT "no tenant": B2C students and CWY's own teachers are
    // members of a real tenant, so they run through exactly the same
    // authorization as a school's users rather than a parallel set of rules.
    const tenant = slug ? await findTenantBySlug(slug) : await findFirstPartyTenant();

    if (slug && !tenant) {
      // Covers "no such school", "suspended" and "archived" identically. A
      // distinguishable error would confirm which slugs name real schools.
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

/** Session guard. Attaches `req.user`; does not resolve a membership. */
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

/** Attach the user when a session exists, but never reject. */
export async function attachUser(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    req.user = (await resolveUser(req)) ?? undefined;
  } catch {
    req.user = undefined;
  }
  next();
}

/**
 * Require an ACTIVE membership in the resolved tenant.
 *
 * Use on every tenant-scoped route. After this, `req.tenant` and
 * `req.membership` are both guaranteed present, which is what lets the resource
 * loaders below take a tenant id without re-checking it.
 *
 * A platform operator does NOT pass this by virtue of their platform role. They
 * need a real membership, or an explicit support action — see
 * `requireSupportAccess`.
 */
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

  const membership = await findMembership(tenant.id, user.id);
  if (!membership || membership.status !== 'ACTIVE') {
    // Identical for "not a member", "invited but not activated", "suspended"
    // and "left". Distinguishing them here would let anyone enumerate a
    // school's roster by watching which ids produce which error.
    logger.warn('Tenant membership check failed', {
      userId: user.id,
      tenantId: tenant.id,
      status: membership?.status ?? 'none',
    });
    fail(res, 403, 'Forbidden');
    return;
  }

  req.membership = membership;
  next();
}

/** Build the context the capability module reasons over. */
export function capabilityContext(req: Request): CapabilityContext {
  return {
    platformRole: req.user?.platformRole ?? 'USER',
    membershipRole: req.membership?.role ?? null,
    membershipActive: req.membership?.status === 'ACTIVE',
    tenantPolicy: req.tenant
      ? {
          teachersMayCreateStudents: req.tenant.teachersMayCreateStudents,
          teachersMayResetStudents: req.tenant.teachersMayResetStudents,
        }
      : undefined,
    supportAccess: req.supportAccess === true,
  };
}

/**
 * Require a capability.
 *
 * NECESSARY, NOT SUFFICIENT — the same warning as on `can()`. Passing this means
 * the caller's role permits actions of this kind; it says nothing about the
 * specific row they named. Pair it with the matching resource loader.
 */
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

/**
 * Require a platform role, for the `/admin` platform surface.
 *
 * Separate from `requireCapability` because it gates a whole surface. A school
 * admin reaching a platform endpoint must fail exactly as a stranger does — a
 * distinguishable error would confirm the surface exists and is worth attacking.
 */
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

/** Any platform operator (admin or super admin). */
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

/**
 * Require a verified email address.
 *
 * Skipped for tenant-managed students: their address is a reserved `.invalid`
 * synthetic one that no verification mail can ever reach, so requiring
 * verification would lock every roster student out of the product permanently.
 * Their equivalent gate is activation plus `mustChangePassword`.
 */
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

/**
 * Block every route except the password change itself while a temporary
 * credential is outstanding.
 *
 * A temporary password is read aloud across a desk or printed on a slip. Until
 * it is replaced, the account is only as private as that slip, so it must not
 * be usable for anything but replacing it.
 */
export function blockUntilPasswordChanged(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (req.user?.mustChangePassword) {
    fail(res, 403, 'Please choose a new password to continue.');
    return;
  }
  next();
}

/**
 * Reject a caller whose membership role is not valid for the login surface.
 *
 * Rule 9 from the architecture doc: role routes are presentation only. This
 * enforces the other half of that — a real teacher who signs in at the student
 * URL is refused rather than quietly given the student view.
 */
export function requireSurface(surface: LoginSurface) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const role = req.membership?.role;
    if (!role || !SURFACE_ROLES[surface].includes(role)) {
      fail(res, 403, 'Forbidden');
      return;
    }
    req.surface = surface;
    next();
  };
}

/**
 * The board+grade scope for a request.
 *
 * Students are scoped by their membership profile in THIS tenant. Staff pass
 * board and grade explicitly, because they legitimately work across cohorts —
 * but only within their own tenant, which `requireTenantContext` has already
 * established by the time this runs.
 */
export function scopeFor(
  req: Request,
  query: { board?: unknown; grade?: unknown } = {},
): { board: 'ICSE' | 'CBSE'; grade: 'TEN' | 'TWELVE' } | null {
  const membership = req.membership;
  if (!membership) return null;

  if (membership.role === 'STUDENT') {
    if (!membership.board || !membership.grade) return null;
    return { board: membership.board, grade: membership.grade };
  }

  const board = String(query.board ?? '') as 'ICSE' | 'CBSE';
  const grade = String(query.grade ?? '') as 'TEN' | 'TWELVE';
  if (!['ICSE', 'CBSE'].includes(board) || !['TEN', 'TWELVE'].includes(grade)) return null;
  return { board, grade };
}
