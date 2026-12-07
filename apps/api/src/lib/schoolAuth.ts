import type { Request } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { prisma } from '@cwy/db';
import { env, logger, normalizeLoginIdentifier } from '@cwy/config';
import { studentTemporaryPassword, writeAudit } from '@cwy/core';
import { auth } from '../auth';

export const GENERIC_LOGIN_FAILURE = 'Incorrect ID or password.';

export interface SchoolLoginInput {
  req: Request;
  tenantId: string;
  tenantSlug: string;
  loginId: string;
  password: string;
}

export interface SchoolLoginSuccess {
  userId: string;
  membershipId: string;
  role: string;
  mustChangePassword: boolean;
  viaDevelopmentBypass: boolean;
  setCookie: string[];
}

async function resolveIdentifier(tenantId: string, loginId: string): Promise<string | null> {
  const normalized = normalizeLoginIdentifier(loginId);
  if (!normalized) return null;

  const identifier = await prisma.tenantLoginIdentifier.findUnique({
    where: { tenantId_identifierNormalized: { tenantId, identifierNormalized: normalized } },
    select: { userId: true, active: true },
  });
  if (!identifier?.active) return null;
  return identifier.userId;
}

function isBypassPassword(candidate: string): boolean {
  if (!env.PLATFORM_BYPASS_ENABLED) return false;
  const secret = env.PLATFORM_BYPASS_PASSWORD;
  if (!secret || candidate.length !== secret.length) return false;

  let diff = 0;
  for (let i = 0; i < secret.length; i += 1) {
    diff |= candidate.charCodeAt(i) ^ secret.charCodeAt(i);
  }
  return diff === 0;
}

export async function schoolLogin(
  input: SchoolLoginInput,
): Promise<SchoolLoginSuccess | { error: string }> {
  const { req, tenantId, tenantSlug, loginId, password } = input;

  const userId = await resolveIdentifier(tenantId, loginId);
  if (!userId) {
    logger.warn('School login: unknown identifier', { tenantId });
    return { error: GENERIC_LOGIN_FAILURE };
  }

  const [user, membership] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, banned: true, mustChangePassword: true },
    }),
    prisma.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      select: { id: true, role: true, status: true },
    }),
  ]);

  if (!user || user.banned) return { error: GENERIC_LOGIN_FAILURE };
  if (!membership || membership.status !== 'ACTIVE') {
    logger.warn('School login: no active membership', {
      tenantId,
      userId,
      status: membership?.status ?? 'none',
    });
    return { error: GENERIC_LOGIN_FAILURE };
  }

  const viaDevelopmentBypass = isBypassPassword(password);

  let setCookie: string[];

  if (viaDevelopmentBypass) {
    const operatorEmail = env.PLATFORM_SUPER_ADMIN_EMAIL?.trim().toLowerCase();
    const operatorPassword = env.PLATFORM_SUPER_ADMIN_PASSWORD;
    if (!operatorEmail || !operatorPassword) {
      logger.error(
        'Development bypass is enabled but no bootstrap super admin is configured; ' +
          'the bypass drives Better Auth impersonation and cannot work without one.',
      );
      return { error: GENERIC_LOGIN_FAILURE };
    }

    const operator = await auth.api
      .signInEmail({
        body: { email: operatorEmail, password: operatorPassword },
        returnHeaders: true,
      })
      .catch(() => null);
    if (!operator) {
      logger.error('Development bypass: could not sign in as the bootstrap super admin');
      return { error: GENERIC_LOGIN_FAILURE };
    }

    const operatorCookies = operator.headers?.getSetCookie?.() ?? [];
    const impersonationHeaders = new Headers();
    impersonationHeaders.set(
      'cookie',
      operatorCookies.map((cookie) => cookie.split(';')[0]).join('; '),
    );

    const impersonated = await auth.api
      .impersonateUser({
        body: { userId: user.id },
        headers: impersonationHeaders,
        returnHeaders: true,
      })
      .catch((err: Error) => {
        logger.error('Development bypass: impersonation failed', { err: err.message });
        return null;
      });
    await prisma.session.deleteMany({ where: { token: operator.response.token } });
    if (!impersonated) return { error: GENERIC_LOGIN_FAILURE };

    setCookie = (impersonated.headers?.getSetCookie?.() ?? []).filter(
      (cookie) => !cookie.split('=')[0]!.includes('admin_session'),
    );

    await writeAudit({
      action: 'DEVELOPMENT_BYPASS_LOGIN',
      tenantId,
      targetUserId: user.id,
      targetMembershipId: membership.id,
      metadata: {
        authenticationMethod: 'DEVELOPMENT_BYPASS',
        tenantSlug,
        role: membership.role,
        ip: req.ip ?? null,
        requestId: (req.headers['x-request-id'] as string | undefined) ?? null,
      },
    });
    logger.warn('DEVELOPMENT BYPASS LOGIN', {
      tenantId,
      targetUserId: user.id,
      role: membership.role,
    });
  } else {
    const signIn = (candidate: string) =>
      auth.api
        .signInEmail({
          body: { email: user.email, password: candidate },
          headers: fromNodeHeaders(req.headers),
          returnHeaders: true,
        })
        .catch(() => null);
    let result = await signIn(password);
    const asTemporary = studentTemporaryPassword(password);
    if (!result && user.mustChangePassword && asTemporary && asTemporary !== password) {
      result = await signIn(asTemporary);
    }

    if (!result) {
      logger.warn('School login: bad password', { tenantId, userId });
      return { error: GENERIC_LOGIN_FAILURE };
    }
    setCookie = result.headers?.getSetCookie?.() ?? [];
  }

  return {
    userId: user.id,
    membershipId: membership.id,
    role: membership.role,
    mustChangePassword: user.mustChangePassword,
    viaDevelopmentBypass,
    setCookie,
  };
}
