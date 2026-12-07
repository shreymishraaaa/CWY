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

export const tenantAuthRouter: Router = Router();

tenantAuthRouter.get(
  '/tenant',
  rateLimit({ windowMs: 60_000, max: 30, label: 'tenant-resolve' }),
  asyncHandler(async (req, res) => {
    const parsed = tenantResolveQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 404, 'Not found');

    const tenant = await findTenantBySlug(parsed.data.slug);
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
      acceptsLocalIdentifier: tenant.type === 'SCHOOL',
    });
  }),
);

tenantAuthRouter.post(
  '/auth/school/:slug/login',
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
      mustChangePassword: result.mustChangePassword,
      viaDevelopmentBypass: result.viaDevelopmentBypass,
    });
  }),
);

tenantAuthRouter.post(
  '/auth/change-password',
  requireAuth,
  rateLimit({ windowMs: 60_000, max: 5, label: 'change-password', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = changePasswordBody.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues.find((i) => i.path[0] === 'newPassword');
      return fail(res, 400, issue?.message ?? 'Enter your current password and a new one.');
    }
    if (parsed.data.newPassword === parsed.data.currentPassword) {
      return fail(res, 400, 'Choose a new password, different from the one you signed in with.');
    }

    const user = req.user!;

    if (user.isBootstrapAdmin) {
      return fail(res, 403, 'This account’s password is managed by the environment.');
    }

    const changed = await auth.api
      .changePassword({
        body: {
          currentPassword: parsed.data.currentPassword,
          newPassword: parsed.data.newPassword,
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
          emailVerified: false,
          credentialMode: 'SELF_MANAGED',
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

    await prisma.session.deleteMany({ where: { userId: user.id } });

    logger.info('Credential converted to self-managed', { userId: user.id });
    ok(res, { converted: true, email });
  }),
);
