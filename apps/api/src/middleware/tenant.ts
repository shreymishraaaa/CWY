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
 *
 * Surface enforcement itself is a CLIENT concern, and deliberately so: the API's
 * own paths are `/api/v1/*`, so a request carries no evidence of which surface
 * the person came through. The shells redirect a caller to the surface their
 * membership actually fits (a student reaching `/teacher` lands on `/today`),
 * which is the "redirect to the correct surface" half of the rule. Every
 * endpoint behind that redirect is capability-gated regardless, so the redirect
 * is a courtesy rather than the boundary.
 */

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
      /** True only inside an explicit, audited platform support action. */
      supportAccess?: boolean;
    }
  }
}

/**
 * Resolve the caller for a request, or null.
 *
 * The SESSION proves who they are. Everything that decides what they may do is
 * then read from the `User` row, NOT from the session — and that split is
 * load-bearing.
 *
 * Better Auth caches the session, additional fields included, in a signed cookie
 * for five minutes (`session.cookieCache` in auth.ts). A student who has just
 * replaced their temporary password therefore still carries
 * `mustChangePassword: true` in that cache, so every guard keeps redirecting
 * them to the screen they have already completed — for five minutes, with no
 * error anywhere.
 *
 * This is the same failure the schema header records for the Keycloak era: token
 * claims lagged a profile save, and onboarding re-prompted students who had
 * already finished. A cached copy of mutable authorization state is the bug; the
 * fix is not to keep one.
 *
 * The cost is one primary-key lookup per authenticated request, which is the
 * cheapest query the database can serve.
 */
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
  // A session whose user has been deleted, or who has since been banned. Better
  // Auth's own ban check reads the same cached copy, so it is re-checked here
  // against the live row for the same reason.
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

/** The hostname of the request, lowercased and without its port. */
function hostnameOf(req: Request): string {
  return (req.headers.host ?? '').split(':')[0]!.toLowerCase();
}

/**
 * The API's own public hostname, from the origin it already has to publish.
 *
 * The API is normally served from a subdomain of the root domain (`api.cwy.com`),
 * which the subdomain rule below would otherwise read as a tenant named "api" —
 * a phantom slug on EVERY request, 404ing the root domain and colliding with
 * the header hint on `/school/:slug` through the conflict check. Excluding it
 * by a hardcoded "api" label would encode one deployment's naming; this asserts
 * the actual invariant, that a request arriving at the API's own origin is not
 * addressed to a tenant. BETTER_AUTH_URL is the right source because it is the
 * auth issuer: if it were ever wrong, sign-in would already be broken loudly,
 * so it cannot drift silently the way a second copy of the hostname would.
 */
const API_HOSTNAME = new URL(env.BETTER_AUTH_URL).hostname.toLowerCase();

/**
 * The tenant slug implied by the hostname, if any.
 *
 * The parsing itself is `tenantSlugFromHostname` in @cwy/config, shared with the
 * browser so the host form and the header hint cannot disagree. All this adds is
 * the one exclusion only the server can make: its own origin.
 */
function slugFromHostname(hostname: string): string | null {
  if (hostname === API_HOSTNAME) return null;
  return tenantSlugFromHostname(hostname, PRIMARY_HOST);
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


/**
 * Give a brand-new self-serve sign-up its first-party membership.
 *
 * Public sign-up goes straight to Better Auth's own endpoint, so there is no
 * route of ours to create the membership in. This runs on the first request
 * after sign-up instead, and the conditions are deliberately narrow:
 *
 *   - only in the FIRST-PARTY tenant, which is the only workspace anyone may
 *     join by signing themselves up;
 *   - only for a SELF_MANAGED credential, so a school-provisioned roster
 *     student can never acquire a personal B2C membership as a side effect;
 *   - only when the person has NO memberships at all, so a school's teacher —
 *     who was provisioned into their school and has never signed up for
 *     anything — does not silently become a B2C student too.
 *
 * That last condition is the one that matters. An earlier version of this ran as
 * a Better Auth create hook and fired for every user the server provisioned,
 * which gave every school staff account an unwanted student membership at the
 * root domain.
 */
async function ensureFirstPartyMembership(
  tenant: ResolvedTenant,
  user: AuthUser,
): Promise<boolean> {
  if (tenant.type !== 'FIRST_PARTY') return false;
  if (user.credentialMode !== 'SELF_MANAGED') return false;
  // A platform operator is not a learner. The bootstrap super admin has no
  // membership anywhere by design, so without this the first root-domain call
  // they made enrolled them as a B2C student — counted in CWY's roster, and
  // reported as a STUDENT by `/me`.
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

  let membership = await findMembership(tenant.id, user.id);

  // A just-signed-up B2C student has no membership yet. Create it once, then
  // re-read — see ensureFirstPartyMembership for why the conditions are narrow.
  if (!membership && (await ensureFirstPartyMembership(tenant, user))) {
    membership = await findMembership(tenant.id, user.id);
  }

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

  /*
   * An outstanding temporary credential blocks everything else.
   *
   * Enforced HERE rather than as a separate guard, because "every tenant-scoped
   * route" is exactly the set that must be blocked, and a guard each route has
   * to remember to add is a guard some route will not have. The web app also
   * redirects to /change-password, but that is a courtesy — this is the boundary,
   * and without it a direct API call skips the whole gate.
   *
   * The password-change and credential-conversion routes deliberately use only
   * `requireAuth`, so they stay reachable: they are the way out of this state.
   */
  if (user.mustChangePassword) {
    fail(res, 403, 'Please choose a new password to continue.');
    return;
  }

  req.membership = membership;
  next();
}

/** One support session per operator per school per window, as far as the audit log is concerned. */
const SUPPORT_SESSION_MS = 30 * 60_000;

/**
 * `requireTenantContext`, or an explicit audited support action by the platform
 * super admin — for the school console router ONLY.
 *
 * This is the support flow the capability table's `supportOnly` grants were
 * written for. Being a super admin still opens nothing by itself: the caller
 * has to send a SCHOOL's slug to a router that mounts this guard, and nothing
 * but `/tenant-admin` does. Every other tenant-scoped route — papers, reports,
 * a student's attempts — keeps `requireTenantContext` and keeps answering 403.
 *
 * What it grants is the school console a SCHOOL_ADMIN has, through the same
 * handlers, so a rule the school is held to is a rule support is held to.
 * `req.membership` stays absent, which is the honest state: the operator is not
 * a member, and every handler that writes an audit row records the operator's
 * user id with no membership.
 *
 * The school sees it. One SUPPORT_ACCESS row is written per operator per school
 * per half hour, in the school's own activity log, and each change made inside
 * that window is audited by the handler that made it.
 */
export async function requireTenantContextOrSupport(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const user = req.user;
  const tenant = req.tenant;
  const supportable = user?.platformRole === 'PLATFORM_SUPER_ADMIN' && tenant?.type === 'SCHOOL';
  if (!supportable) return requireTenantContext(req, res, next);

  // An operator who really is a member here (a person who also works at the
  // school) acts as that member, not as support.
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

/** Build the context the capability module reasons over. */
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
): { board: Board; grade: Grade } | null {
  const membership = req.membership;
  if (!membership) return null;

  if (membership.role === 'STUDENT') {
    if (!membership.board || !membership.grade) return null;
    return { board: membership.board, grade: membership.grade };
  }

  // Shape only: boards and grades are rows now, and a code nobody created
  // simply matches nothing in the queries this scope feeds.
  const board = String(query.board ?? '');
  const grade = String(query.grade ?? '');
  if (!LEVEL_CODE_RE.test(board) || !LEVEL_CODE_RE.test(grade)) return null;
  return { board, grade };
}
