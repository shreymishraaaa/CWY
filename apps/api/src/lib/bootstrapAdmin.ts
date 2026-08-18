/**
 * The environment-backed platform super admin.
 *
 * This is the one identity that is NOT provisioned through the UI, and the
 * reasoning is a bootstrapping one: the super-admin console is what creates
 * tenants and platform staff, so somebody has to exist before anyone can be
 * created. A seeded row with a known password would be a permanent credential
 * in source control; an environment secret can be rotated by a restart.
 *
 * Reconciled on EVERY API startup, before the service reports ready:
 *
 *   env is authoritative → the database row is a materialized Better Auth
 *   identity, needed only so sessions, foreign keys and audit attribution have
 *   something to point at.
 *
 * Rotating `PLATFORM_SUPER_ADMIN_PASSWORD` and restarting is therefore the whole
 * rotation procedure. There is no seed command and no database edit.
 */

import { prisma } from '@cwy/db';
import { env, logger } from '@cwy/config';
import { writeAudit } from '@cwy/core';
import { auth } from '../auth';

export interface BootstrapResult {
  status: 'skipped' | 'created' | 'reconciled';
  userId?: string;
}

/**
 * Create or reconcile the bootstrap super admin.
 *
 * Never logs the password or its hash. Throws only for a configuration conflict
 * the operator must resolve — see the takeover check below.
 */
export async function ensureBootstrapSuperAdmin(): Promise<BootstrapResult> {
  const email = env.PLATFORM_SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.PLATFORM_SUPER_ADMIN_PASSWORD;

  // Both-or-neither is already enforced in env parsing; this is the "neither"
  // branch. A contributor running the stack locally without platform access
  // should not be blocked, but they should be told why /admin will not let them
  // in — a silent skip here presents later as an inexplicable 403.
  if (!email || !password) {
    logger.warn(
      'PLATFORM_SUPER_ADMIN_EMAIL/PASSWORD are unset; no platform super admin will exist. ' +
        'The /admin surface will reject every sign-in until they are configured.',
    );
    return { status: 'skipped' };
  }

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, isBootstrapAdmin: true, platformRole: true },
  });

  // The takeover guard.
  //
  // If the configured email already belongs to an ordinary user — a student who
  // happened to sign up with it, or a former staff account — silently promoting
  // them to super admin would hand platform control to whoever controls that
  // mailbox. Fail startup instead and make the operator choose.
  if (existing && !existing.isBootstrapAdmin) {
    throw new Error(
      `PLATFORM_SUPER_ADMIN_EMAIL (${email}) is already attached to a non-bootstrap user ` +
        `(${existing.id}). Refusing to take over that account. Choose a different address, ` +
        `or remove that user first.`,
    );
  }

  if (!existing) {
    // Created through the real sign-up path so the credential hashes exactly as
    // any other does. A hand-inserted User row has no Account and can never sign
    // in — the failure looks like "correct password rejected".
    await auth.api.signUpEmail({
      body: {
        email,
        password,
        name: 'Platform Super Admin',
      },
    });

    const created = await prisma.user.update({
      where: { email },
      data: {
        platformRole: 'PLATFORM_SUPER_ADMIN',
        isBootstrapAdmin: true,
        // An operational account, not a person with a mailbox to confirm. It
        // must be usable the moment the process is up.
        emailVerified: true,
        // Reset authority stays with the environment, not with any tenant.
        credentialMode: 'SELF_MANAGED',
        credentialManagerTenantId: null,
        mustChangePassword: false,
        banned: false,
      },
      select: { id: true },
    });

    logger.info('Bootstrap super admin created', { userId: created.id });
    await writeAudit({
      action: 'BOOTSTRAP_ADMIN_RECONCILED',
      actorUserId: created.id,
      targetUserId: created.id,
      metadata: { outcome: 'created' },
    });
    return { status: 'created', userId: created.id };
  }

  // ── Reconcile an existing bootstrap row ──
  //
  // Better Auth exposes no "does this password already match" check without
  // reaching into its hashing internals, so the credential is SET on every
  // startup rather than compared.
  //
  // RESTART CONSEQUENCE, documented deliberately: because the password is
  // re-set unconditionally, every existing bootstrap session is revoked on every
  // API restart. A super admin is signed out by a deploy and has to sign in
  // again. That is the correct trade — the alternative is that a rotated secret
  // leaves the OLD credential's sessions alive, which would mean rotation did
  // not actually revoke anything.
  await auth.api.setUserPassword({
    body: { newPassword: password, userId: existing.id },
    headers: new Headers(),
  });

  await prisma.user.update({
    where: { id: existing.id },
    data: {
      // Re-asserted so a UI mistake or a stray write cannot demote or disable
      // the one identity that can fix such a mistake.
      platformRole: 'PLATFORM_SUPER_ADMIN',
      isBootstrapAdmin: true,
      emailVerified: true,
      credentialMode: 'SELF_MANAGED',
      credentialManagerTenantId: null,
      mustChangePassword: false,
      banned: false,
      banReason: null,
      banExpires: null,
    },
  });

  // Revoked AFTER the new credential is in place, so there is no window in which
  // neither the old nor the new secret works.
  const revoked = await prisma.session.deleteMany({ where: { userId: existing.id } });

  logger.info('Bootstrap super admin reconciled', {
    userId: existing.id,
    sessionsRevoked: revoked.count,
  });
  await writeAudit({
    action: 'BOOTSTRAP_ADMIN_RECONCILED',
    actorUserId: existing.id,
    targetUserId: existing.id,
    metadata: { outcome: 'reconciled', sessionsRevoked: revoked.count },
  });

  return { status: 'reconciled', userId: existing.id };
}
