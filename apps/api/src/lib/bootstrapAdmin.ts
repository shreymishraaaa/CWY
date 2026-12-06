import { prisma } from '@cwy/db';
import { env, logger } from '@cwy/config';
import { writeAudit } from '@cwy/core';
import { auth } from '../auth';
import { setUserPassword } from './setPassword';

export interface BootstrapResult {
  status: 'skipped' | 'created' | 'reconciled';
  userId?: string;
}

export async function ensureBootstrapSuperAdmin(): Promise<BootstrapResult> {
  const email = env.PLATFORM_SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.PLATFORM_SUPER_ADMIN_PASSWORD;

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

  if (existing && !existing.isBootstrapAdmin) {
    throw new Error(
      `PLATFORM_SUPER_ADMIN_EMAIL (${email}) is already attached to a non-bootstrap user ` +
        `(${existing.id}). Refusing to take over that account. Choose a different address, ` +
        `or remove that user first.`,
    );
  }

  if (!existing) {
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
        emailVerified: true,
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

  await setUserPassword(existing.id, password);

  await prisma.user.update({
    where: { id: existing.id },
    data: {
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
