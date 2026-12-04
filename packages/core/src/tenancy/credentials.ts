import { randomBytes, randomInt } from 'node:crypto';
import { prisma } from '@cwy/db';
import { INTERNAL_EMAIL_DOMAIN, normalizeLoginIdentifier } from '@cwy/config';

const TRANSCRIBABLE = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateTemporaryPassword(): string {
  const groups: string[] = [];
  for (let g = 0; g < 4; g += 1) {
    let group = '';
    for (let i = 0; i < 4; i += 1) {
      group += TRANSCRIBABLE[randomInt(TRANSCRIBABLE.length)];
    }
    groups.push(group);
  }
  return groups.join('-');
}

export function studentTemporaryPassword(admissionNumber: string): string | null {
  return normalizeLoginIdentifier(admissionNumber);
}

export function internalEmailFor(tenantId: string, normalizedIdentifier: string): string {
  const suffix = randomBytes(6).toString('hex');
  const local = `${tenantId.slice(0, 12)}.${normalizedIdentifier.replace(/[^a-z0-9]/g, '')}`
    .slice(0, 48)
    .replace(/\.+$/, '');
  return `${local}.${suffix}@${INTERNAL_EMAIL_DOMAIN}`.toLowerCase();
}

export async function mayTenantResetCredential(
  tenantId: string,
  targetUserId: string,
): Promise<{ allowed: boolean; reason?: string }> {
  const user = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      credentialMode: true,
      credentialManagerTenantId: true,
      platformRole: true,
      isBootstrapAdmin: true,
    },
  });
  if (!user) return { allowed: false, reason: 'not_found' };

  if (user.isBootstrapAdmin) return { allowed: false, reason: 'bootstrap_identity' };
  if (user.platformRole !== 'USER') return { allowed: false, reason: 'platform_operator' };
  if (user.credentialMode !== 'TENANT_MANAGED') return { allowed: false, reason: 'self_managed' };
  if (user.credentialManagerTenantId !== tenantId) {
    return { allowed: false, reason: 'managed_by_other_tenant' };
  }

  const membership = await prisma.tenantMembership.findUnique({
    where: { tenantId_userId: { tenantId, userId: targetUserId } },
    select: { role: true, status: true },
  });
  if (!membership || membership.status !== 'ACTIVE') {
    return { allowed: false, reason: 'no_active_membership' };
  }
  if (membership.role !== 'STUDENT') return { allowed: false, reason: 'not_a_student' };

  return { allowed: true };
}
