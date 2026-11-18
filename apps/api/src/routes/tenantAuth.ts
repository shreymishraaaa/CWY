import { Router } from 'express';
import { prisma } from '@cwy/db';
import { logger, isWellFormedTenantSlug, type LoginSurface } from '@cwy/config';
import {
  activateStudentBody,
  changePasswordBody,
  convertCredentialBody,
  schoolLoginBody,
  tenantResolveQuery,
} from '@cwy/config/contracts';
import { findTenantBySlug, writeAudit } from '@cwy/core';
import { auth } from '../auth';
import { requireAuth } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { fail, ok } from '../lib/envelope';
import { GENERIC_LOGIN_FAILURE, schoolLogin } from '../lib/schoolAuth';
import { setUserPassword } from '../lib/setPassword';

/**
 * Tenant-aware authentication.
 *
 * Better Auth owns `/api/auth/*` and handles ordinary email+password sign-in for
 * self-managed accounts unchanged. This router adds only what tenancy needs: a
 * public login-page lookup, school sign-in by local identifier, and the
 * credential lifecycle for tenant-managed students.
 */
export const tenantAuthRouter: Router = Router();

// ── Public tenant resolution ────────────────────────────────────────────────

/**
 * GET /api/v1/tenant?slug= — safe metadata for rendering a login page.
 *
 * PUBLIC and unauthenticated, because it has to render before anyone signs in.
 * That is exactly why the response is a fixed, hand-listed set of fields rather
 * than a row: no roster, no staff, no counts, no internal ids. Everything here
 * is already visible to anyone who can load the school's URL.
 *
 * Rate-limited because it is the one endpoint that will confirm whether a slug
 * exists, and an unbounded one is a school-name enumeration oracle.
 */
tenantAuthRouter.get(
  '/tenant',
  rateLimit({ windowMs: 60_000, max: 30, label: 'tenant-resolve' }),
  asyncHandler(async (req, res) => {
    const parsed = tenantResolveQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 404, 'Not found');

    const tenant = await findTenantBySlug(parsed.data.slug);
    // Suspended and archived tenants resolve identically to non-existent ones.
    if (!tenant) return fail(res, 404, 'Not found');

    const surfaces: LoginSurface[] = ['STUDENT', 'TEACHER', 'ADMIN'];

    ok(res, {
      slug: tenant.slug,
      name: tenant.name,
      type: tenant.type,
      signupPolicy: tenant.signupPolicy,
      logoUrl: tenant.logoUrl,
      themeColor: tenant.themeColor,
      surfaces,
      // A school tenant signs students in by local ID; the first-party tenant
      // uses email. This is what tells the login form which field to render.
      acceptsLocalIdentifier: tenant.type === 'SCHOOL',
    });
  }),
);

// ── School sign-in ──────────────────────────────────────────────────────────

/**
 * POST /api/v1/auth/school/:slug/login
 *
 * The slug is in the PATH, not the body. A body-supplied tenant would make
 * "admission number 1234" a login attempt against every school at once.
 */
tenantAuthRouter.post(
  '/auth/school/:slug/login',
  // Tighter than the global limiter: this endpoint takes a password, and the
  // identifier space at a school is small and guessable (roll numbers 1–2000).
  rateLimit({ windowMs: 60_000, max: 10, label: 'school-login' }),
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug ?? '').toLowerCase();
    if (!isWellFormedTenantSlug(slug)) return fail(res, 400, GENERIC_LOGIN_FAILURE);

    const parsed = schoolLoginBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, GENERIC_LOGIN_FAILURE);

    const tenant = await findTenantBySlug(slug);
    if (!tenant) return fail(res, 400, GENERIC_LOGIN_FAILURE);

    const result = await schoolLogin({
      req,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      loginId: parsed.data.loginId,
      password: parsed.data.password,
    });

    if ('error' in result) return fail(res, 401, result.error);

    if (result.setCookie.length > 0) res.append('Set-Cookie', result.setCookie);

    ok(res, {
      userId: result.userId,
      role: result.role,
      tenantSlug: tenant.slug,
      // The client routes on this and blocks every other screen until cleared.
      mustChangePassword: result.mustChangePassword,
      viaDevelopmentBypass: result.viaDevelopmentBypass,
    });
  }),
);

// ── Credential lifecycle ────────────────────────────────────────────────────

/**
 * POST /api/v1/auth/change-password
 *
 * The route a forced password change lands on. Deliberately NOT behind
 * `blockUntilPasswordChanged` — it is the one thing a person holding a temporary
 * credential must be able to do.
 */
tenantAuthRouter.post(
  '/auth/change-password',
  requireAuth,
  rateLimit({ windowMs: 60_000, max: 5, label: 'change-password', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = changePasswordBody.safeParse(req.body);
    if (!parsed.success) {
      // The rule the password broke, worded as the form's checklist words it.
      const issue = parsed.error.issues.find((i) => i.path[0] === 'newPassword');
      return fail(res, 400, issue?.message ?? 'Enter your current password and a new one.');
    }
    // A school student's temporary password is their admission number, which
    // passes no rule a chosen one must — but the same string typed twice is
    // not a change, whatever it is.
    if (parsed.data.newPassword === parsed.data.currentPassword) {
      return fail(res, 400, 'Choose a new password, different from the one you signed in with.');
    }

    const user = req.user!;

    // The bootstrap identity's credential comes from the environment and is
    // re-set on every startup. Letting it be changed here would produce a
    // password that works until the next restart and then silently stops.
    if (user.isBootstrapAdmin) {
      return fail(res, 403, 'This account’s password is managed by the environment.');
    }

    const changed = await auth.api
      .changePassword({
        body: {
          currentPassword: parsed.data.currentPassword,
          newPassword: parsed.data.newPassword,
          // Every other session is invalidated: a temporary password may have
          // been used on a shared machine, and leaving those sessions alive
          // would mean changing it accomplished nothing.
          revokeOtherSessions: true,
        },
        headers: new Headers({ cookie: req.headers.cookie ?? '' }),
        returnHeaders: true,
      })
      .catch(() => null);

    if (!changed) return fail(res, 400, 'That current password is not correct.');

    await prisma.user.update({
      where: { id: user.id },
      data: { mustChangePassword: false, passwordChangedAt: new Date() },
    });

    const setCookie = changed.headers?.getSetCookie?.() ?? [];
    if (setCookie.length > 0) res.append('Set-Cookie', setCookie);

    await writeAudit({
      action: 'SESSIONS_REVOKED',
      actorUserId: user.id,
      targetUserId: user.id,
      metadata: { reason: 'password_change' },
    });

    ok(res, { changed: true });
  }),
);

/**
 * POST /api/v1/auth/school/:slug/activate
 *
 * Roster activation: a student claims a staff-created account with the code they
 * were issued, and chooses their own password.
 *
 * Only reachable when the tenant's policy is ROSTER_ACTIVATION. Every failure
 * returns the same message, for the same reason school login does — otherwise
 * this endpoint tells an attacker which roll numbers exist.
 */
tenantAuthRouter.post(
  '/auth/school/:slug/activate',
  rateLimit({ windowMs: 60_000, max: 5, label: 'school-activate' }),
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug ?? '').toLowerCase();
    if (!isWellFormedTenantSlug(slug)) return fail(res, 400, GENERIC_LOGIN_FAILURE);

    const parsed = activateStudentBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, GENERIC_LOGIN_FAILURE);

    const tenant = await findTenantBySlug(slug);
    if (!tenant || tenant.signupPolicy !== 'ROSTER_ACTIVATION') {
      return fail(res, 400, GENERIC_LOGIN_FAILURE);
    }

    // The activation code IS the current (temporary) password. Reusing the
    // credential rather than storing a second secret means there is only one
    // thing to expire, revoke and rate-limit.
    const result = await schoolLogin({
      req,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      loginId: parsed.data.loginId,
      password: parsed.data.activationCode,
    });
    if ('error' in result) return fail(res, 401, result.error);

    const changed = await auth.api
      .changePassword({
        body: {
          currentPassword: parsed.data.activationCode,
          newPassword: parsed.data.newPassword,
          revokeOtherSessions: true,
        },
        headers: new Headers({
          cookie: result.setCookie.map((cookie) => cookie.split(';')[0]).join('; '),
        }),
        returnHeaders: true,
      })
      .catch(() => null);
    if (!changed) return fail(res, 400, GENERIC_LOGIN_FAILURE);

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: result.userId },
        data: { mustChangePassword: false, passwordChangedAt: new Date() },
      });
      await tx.studentMembershipProfile.updateMany({
        where: { membershipId: result.membershipId },
        data: { activatedAt: new Date() },
      });
    });

    const setCookie = changed.headers?.getSetCookie?.() ?? [];
    if (setCookie.length > 0) res.append('Set-Cookie', setCookie);

    logger.info('Roster student activated', {
      tenantId: tenant.id,
      userId: result.userId,
    });
    ok(res, { activated: true, tenantSlug: tenant.slug });
  }),
);

/**
 * POST /api/v1/auth/convert-credential
 *
 * Convert a school-managed credential to a self-managed one.
 *
 * ONE-WAY and deliberately explicit. After this the school can no longer reset
 * the password, so it must never happen as a side effect of an ordinary profile
 * save. The student keeps every membership and all their learning history.
 */
tenantAuthRouter.post(
  '/auth/convert-credential',
  requireAuth,
  rateLimit({ windowMs: 60 * 60_000, max: 3, label: 'convert-credential', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = convertCredentialBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Enter a valid email and a password.');

    const user = req.user!;
    if (user.credentialMode !== 'TENANT_MANAGED') {
      return fail(res, 409, 'This account already manages its own password.');
    }

    const email = parsed.data.email.trim().toLowerCase();
    const taken = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (taken && taken.id !== user.id) {
      return fail(res, 409, 'That email address is already in use.');
    }

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          email,
          // The new address has NOT been proven yet. Marking it verified here
          // would let someone claim an address they do not control and then use
          // password reset against it.
          emailVerified: false,
          credentialMode: 'SELF_MANAGED',
          // Both halves in one statement: the CHECK constraint requires
          // SELF_MANAGED to have no managing tenant, so this cannot be split.
          credentialManagerTenantId: null,
          mustChangePassword: false,
          passwordChangedAt: new Date(),
        },
      });
      await writeAudit(
        {
          action: 'CREDENTIAL_MODE_CONVERTED',
          tenantId: user.credentialManagerTenantId,
          actorUserId: user.id,
          targetUserId: user.id,
          metadata: { from: 'TENANT_MANAGED', to: 'SELF_MANAGED' },
        },
        tx,
      );
    });

    await setUserPassword(user.id, parsed.data.newPassword);

    // Every existing session dies, including any the school still holds.
    await prisma.session.deleteMany({ where: { userId: user.id } });

    logger.info('Credential converted to self-managed', { userId: user.id });
    ok(res, { converted: true, email });
  }),
);
