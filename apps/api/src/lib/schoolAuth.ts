/**
 * School sign-in: resolving a tenant-local identifier to a Better Auth session.
 *
 * ONE boundary, deliberately. Better Auth owns a globally unique `User.email`
 * and the password hash in `Account`; a school student may have only an
 * admission number. Rather than spreading synthetic-email handling across every
 * route that touches a student, all of it lives here:
 *
 *     resolved tenant + normalized local identifier → User → Better Auth credential
 *
 * When Better Auth gains a native username credential, this file is the only one
 * that has to change.
 */

import type { Request } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { prisma } from '@cwy/db';
import { env, logger, normalizeLoginIdentifier } from '@cwy/config';
import { studentTemporaryPassword, writeAudit } from '@cwy/core';
import { auth } from '../auth';

/**
 * The single message every school sign-in failure returns.
 *
 * Unknown identifier, wrong password, inactive membership and suspended tenant
 * all produce this exact string. Distinguishing them would turn the login form
 * into a roster oracle: an attacker who knows a school's URL could enumerate
 * valid admission numbers by watching which ones say "wrong password".
 */
export const GENERIC_LOGIN_FAILURE = 'Incorrect ID or password.';

export interface SchoolLoginInput {
  req: Request;
  tenantId: string;
  tenantSlug: string;
  /** Already normalized by the contract schema, but re-normalized defensively. */
  loginId: string;
  password: string;
}

export interface SchoolLoginSuccess {
  userId: string;
  membershipId: string;
  role: string;
  mustChangePassword: boolean;
  /** True when the development bypass was used instead of the real password. */
  viaDevelopmentBypass: boolean;
  /** Set-Cookie headers to forward to the client. */
  setCookie: string[];
}

/**
 * Resolve a tenant-local identifier to a user id.
 *
 * Returns null rather than throwing, so every failure path above collapses into
 * the same generic message.
 */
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

/**
 * Is the development bypass being used, and is it allowed?
 *
 * The bypass lets a developer authenticate AS a target account using a shared
 * secret, to see exactly what that student or teacher sees. It does NOT elevate
 * the target's role, skip their membership checks, or apply anywhere but login.
 *
 * AGENTS.md records why this is fenced so hard: the pre-migration codebase
 * shipped a `/auth/dev-session` endpoint that was found ENABLED IN PRODUCTION,
 * minting admin tokens for anyone who knew the URL. Three controls make that
 * unreachable here rather than merely unlikely:
 *
 *   1. env parsing REFUSES TO BOOT if the flag is true and NODE_ENV=production;
 *   2. the flag defaults to false everywhere and the secret lives only in the
 *      environment;
 *   3. this function is reachable from the login path alone — never from
 *      password reset, account creation or token minting.
 *
 * The comparison is length-checked first and constant-time second, so the
 * secret's length is the only thing timing can reveal.
 */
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

/**
 * Sign in through a school surface.
 *
 * The order of checks matters: the tenant and identifier are resolved BEFORE any
 * credential is considered, so the bypass can never be used to authenticate as
 * someone who is not actually a member of the resolved tenant.
 */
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

  // Every one of these is the same answer to the caller.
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
    /**
     * Enter the target account through Better Auth's OWN impersonation flow.
     *
     * The server holds the bootstrap super admin's password (it reconciles it on
     * every startup), so it can sign in as that operator and then impersonate
     * the target — entirely through supported server APIs, with no session-row
     * forging and no cookie signing by hand.
     *
     * Three things fall out of doing it this way rather than minting a session
     * directly, and they are the reason for the extra round trip:
     *
     *   - the session records `impersonatedBy`, so the database itself shows the
     *     session was not the student signing in;
     *   - it expires on Better Auth's short impersonation timeout rather than
     *     the 30-day session default;
     *   - it is the exact mechanism the production support flow will use, so
     *     removing this bypass later deletes a branch rather than rewriting one.
     */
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

    // Forward the operator's fresh cookies as the impersonation call's own auth.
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
    // The operator's own session existed only to authorize the call above.
    // Left alive it is a 30-day super-admin session nobody signed into.
    await prisma.session.deleteMany({ where: { token: operator.response.token } });
    if (!impersonated) return { error: GENERIC_LOGIN_FAILURE };

    // Only the impersonated session's cookies reach the browser. Better Auth
    // also sets `admin_session`, which carries the operator's session token so
    // that `stop-impersonating` can restore it — forwarded, the bypass user
    // would hold a way back to the super admin.
    setCookie = (impersonated.headers?.getSetCookie?.() ?? []).filter(
      (cookie) => !cookie.split('=')[0]!.includes('admin_session'),
    );

    // The audit event records WHO was entered and HOW — never the secret.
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
    // While the temporary password — the admission number — is still in use,
    // it is accepted as the sign-in ID is: whatever its case or spacing. It was
    // stored normalised (`studentTemporaryPassword`), and a student typing
    // "AB123" from their admission card must not be refused on day one. A
    // password the student chose is never normalised.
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
