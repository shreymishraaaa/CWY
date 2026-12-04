import { prisma, type Prisma } from '@cwy/db';
import { logger } from '@cwy/config';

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
  | 'SUPPORT_ACCESS'
  | 'DEVELOPMENT_BYPASS_LOGIN';

export interface AuditEntry {
  action: AuditActionName;
  tenantId?: string | null;
  actorUserId?: string | null;
  actorMembershipId?: string | null;
  targetUserId?: string | null;
  targetMembershipId?: string | null;
  targetResourceId?: string | null;
  metadata?: Record<string, unknown>;
  requestId?: string | null;
}

export async function writeAudit(entry: AuditEntry, tx?: Prisma.TransactionClient): Promise<void> {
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
