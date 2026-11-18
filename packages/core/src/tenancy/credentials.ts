/**
 * Credential-mode rules and the generation of one-time secrets.
 *
 * Pure functions and plain database reads only. Nothing here writes a password
 * — Better Auth owns hashing, and this package must not reach into it. The
 * callers in `apps/api` combine these decisions with Better Auth's supported
 * server API.
 */

import { randomBytes, randomInt } from 'node:crypto';
import { prisma } from '@cwy/db';
import { INTERNAL_EMAIL_DOMAIN, normalizeLoginIdentifier } from '@cwy/config';

/**
 * A temporary password a staff member reads out or prints.
 *
 * Shaped for transcription, not for a password manager: it will be spoken
 * across a desk or written on a slip, so it avoids the character pairs that get
 * misread (0/O, 1/l/I) and groups into chunks. It is not meant to be strong for
 * long — `mustChangePassword` forces it to be replaced on first use, and every
 * prior session is revoked when it is issued.
 *
 * 4 groups from a 28-character alphabet is ~76 bits, which is far beyond what a
 * secret with that lifetime needs.
 */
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

/**
 * A school student's temporary password: their admission number.
 *
 * Set when the student is created and again whenever staff reset it, and
 * replaced by one the student chooses at first sign-in (`mustChangePassword`).
 * Normalised exactly as the sign-in ID is (`normalizeLoginIdentifier`), so the
 * two can never disagree about what "their admission number" is: "AB 123" and
 * "ab 123" are one number. Sign-in applies the same normalisation to a typed
 * password while the temporary one is still in use, so case does not lock a
 * student out on day one.
 *
 * Null when the admission number is empty after normalising.
 */
export function studentTemporaryPassword(admissionNumber: string): string | null {
  return normalizeLoginIdentifier(admissionNumber);
}

/**
 * A synthetic address for a student who has no email.
 *
 * Better Auth requires a unique `User.email`; a roster student may only ever
 * have an admission number. The `.invalid` TLD is reserved by RFC 2606 and can
 * never resolve, which is the guarantee that matters: even if some future code
 * path tries to send to it, no message can leave.
 *
 * This is an authentication-adapter detail. It is never shown as the student's
 * email, never a delivery target, and never sent a verification or reset link.
 * Keeping it behind this one helper is what will make it replaceable when
 * Better Auth gains a native username credential.
 */
export function internalEmailFor(tenantId: string, normalizedIdentifier: string): string {
  // The random suffix keeps the address unique even if a student is deleted and
  // an identical login ID is later reissued to someone else — reusing the
  // address would silently attach the new person to the old identity row.
  const suffix = randomBytes(6).toString('hex');
  const local = `${tenantId.slice(0, 12)}.${normalizedIdentifier.replace(/[^a-z0-9]/g, '')}`
    .slice(0, 48)
    .replace(/\.+$/, '');
  return `${local}.${suffix}@${INTERNAL_EMAIL_DOMAIN}`.toLowerCase();
}

/**
 * May staff of `tenantId` issue a new password for this user?
 *
 * Every clause is a separate way this has gone wrong elsewhere:
 *
 *  - a SELF_MANAGED account is never resettable by a school, no matter how many
 *    memberships it holds there. Once a student converts to a personal
 *    credential the school's authority over it is gone permanently;
 *  - the managing tenant must be THIS tenant, not merely some tenant. A student
 *    managed by school A who also has a membership at school B must not be
 *    resettable by school B;
 *  - staff and platform operators are excluded outright, so a compromised
 *    school-admin account cannot be used to seize a platform identity;
 *  - the target must hold an ACTIVE STUDENT membership here, so a suspended or
 *    departed student cannot be silently reactivated by way of a reset.
 */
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
