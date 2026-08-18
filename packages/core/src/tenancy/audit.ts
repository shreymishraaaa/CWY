/**
 * The append-only audit trail.
 *
 * One writer, because an audit row that is sometimes written is worse than none
 * — it makes absence look like proof that nothing happened.
 *
 * `metadata` is assembled field by field at each call site and never spread from
 * a request body. Spreading is how a password, a reset token or an answer key
 * ends up permanently recorded in a table that is, by design, never deleted.
 */

import { prisma, type Prisma } from '@cwy/db';
import { logger } from '@cwy/config';

/**
 * The actions the application actually writes.
 *
 * Deliberately narrower than the `AuditAction` database enum. The enum also
 * carries MEMBERSHIP_CREATED, IDENTIFIER_CREATED, IDENTIFIER_DEACTIVATED and
 * SUPPORT_ACCESS, which nothing writes yet: the first two are already covered by
 * STAFF_CREATED / STUDENT_CREATED (whose metadata carries the roster numbers),
 * and SUPPORT_ACCESS belongs to the audited support flow that is not built.
 *
 * They stay in the database enum because dropping a Postgres enum value means
 * rebuilding the type, and widening this union again when the support flow lands
 * costs nothing. They are kept out of THIS union so a caller cannot write an
 * action the audit screen has no words for.
 */
export type AuditActionName =
  | 'TENANT_CREATED'
  | 'TENANT_UPDATED'
  | 'TENANT_SUSPENDED'
  | 'TENANT_ARCHIVED'
  | 'MEMBERSHIP_ROLE_CHANGED'
  | 'MEMBERSHIP_STATUS_CHANGED'
  | 'STUDENT_CREATED'
  | 'STUDENT_BULK_IMPORTED'
  | 'STAFF_CREATED'
  | 'CLASSROOM_CREATED'
  | 'CLASSROOM_ASSIGNED'
  | 'CLASSROOM_ENROLLED'
  | 'PASSWORD_RESET_ISSUED'
  | 'SESSIONS_REVOKED'
  | 'CREDENTIAL_MODE_CONVERTED'
  | 'BOOTSTRAP_ADMIN_RECONCILED'
  | 'DEVELOPMENT_BYPASS_LOGIN';

export interface AuditEntry {
  action: AuditActionName;
  tenantId?: string | null;
  actorUserId?: string | null;
  actorMembershipId?: string | null;
  targetUserId?: string | null;
  targetMembershipId?: string | null;
  targetResourceId?: string | null;
  /** Safe structured detail only. Never a raw request body. */
  metadata?: Record<string, unknown>;
  requestId?: string | null;
}

/**
 * Write one audit row.
 *
 * Accepts an optional transaction client so an audit row can be written in the
 * same transaction as the change it records — a provisioning transaction that
 * rolls back must not leave behind a log line claiming a student was created.
 *
 * Never throws. A failed audit write is logged loudly but does not fail the
 * operation the caller was performing: refusing a school admin's password reset
 * because the log table was briefly unavailable trades a real outage for a
 * record-keeping gap.
 */
export async function writeAudit(
  entry: AuditEntry,
  tx?: Prisma.TransactionClient,
): Promise<void> {
  const client = tx ?? prisma;
  try {
    await client.tenantAuditLog.create({
      data: {
        action: entry.action,
        tenantId: entry.tenantId ?? null,
        actorUserId: entry.actorUserId ?? null,
        actorMembershipId: entry.actorMembershipId ?? null,
        targetUserId: entry.targetUserId ?? null,
        targetMembershipId: entry.targetMembershipId ?? null,
        targetResourceId: entry.targetResourceId ?? null,
        metadata: (entry.metadata ?? {}) as Prisma.InputJsonValue,
        requestId: entry.requestId ?? null,
      },
    });
  } catch (err) {
    logger.error('Audit write failed', {
      action: entry.action,
      tenantId: entry.tenantId,
      err: (err as Error).message,
    });
  }
}
