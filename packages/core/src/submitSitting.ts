import { logger, type Board, type Grade } from '@cwy/config';
import { paperClockEnforced, paperClockExpired, paperEndsAt } from '@cwy/config/contracts';
import { prisma } from '@cwy/db';
import {
  enqueueClassMoveApply,
  enqueueReportGeneration,
  invalidateTeacherOverview,
  recordJobQueued,
} from '@cwy/utilities';
import { closeOpenLadders } from './finalizeAttempt';
import { recomputeConfidenceBands } from './confidenceBand';
import { startClassMoveCountdown } from './tenancy/classMoves';
import { scopeOfStudentInTenant } from './tenancy/tenants';

export interface SubmitSittingInput {
  tenantId: string;
  studentPaperId: string;
  studentId: string;
  paperId: string;
  scope?: { board: Board; grade: Grade } | null;
  at?: Date;
}

export async function submitSitting(input: SubmitSittingInput): Promise<boolean> {
  const { tenantId, studentPaperId, studentId } = input;
  const claimed = await prisma.studentPaper.updateMany({
    where: { id: studentPaperId, tenantId, status: { not: 'submitted' } },
    data: { status: 'submitted', submittedAt: input.at ?? new Date() },
  });
  if (claimed.count === 0) return false;

  try {
    await closeOpenLadders({ tenantId, studentPaperId, studentId });
  } catch (err) {
    logger.error('Closing open ladders at submit failed', {
      studentPaperId,
      err: (err as Error).message,
    });
  }

  await recordJobQueued({
    id: studentPaperId,
    type: 'REPORT_GENERATION',
    tenantId,
    studentId,
    studentPaperId,
  });
  await enqueueReportGeneration({ tenantId, studentPaperId, studentId });

  const countdowns = await startClassMoveCountdown(tenantId, studentPaperId);
  for (const hold of countdowns) {
    await enqueueClassMoveApply({ tenantId, holdId: hold.id }, hold.effectiveAt).catch((err) =>
      logger.warn('Class move could not be timed; the sweep will apply it', {
        holdId: hold.id,
        err: (err as Error).message,
      }),
    );
  }

  void invalidateTeacherOverview(tenantId, input.paperId);

  const scope =
    input.scope !== undefined ? input.scope : await scopeOfStudentInTenant(tenantId, studentId);
  if (scope) {
    void recomputeConfidenceBands(tenantId, studentId, scope.board, scope.grade).catch((err) =>
      logger.error('Confidence band recompute failed', {
        studentPaperId,
        err: (err as Error).message,
      }),
    );
  }

  logger.info('StudentPaper submitted', {
    studentPaperId,
    by: input.at ? 'paper-clock' : 'student',
  });
  return true;
}

export interface ClockedSitting {
  id: string;
  tenantId: string;
  studentId: string;
  paperId: string;
  status: string;
  startedAt: Date;
}

export async function submitIfTimeUp(
  sitting: ClockedSitting,
  paper: { timerMode: 'ADVISORY' | 'ENFORCED'; totalSeconds: number },
  now: Date = new Date(),
): Promise<boolean> {
  if (sitting.status !== 'in_progress' || !paperClockEnforced(paper)) return false;
  if (!paperClockExpired(sitting.startedAt, paper.totalSeconds, now)) return false;
  await submitSitting({
    tenantId: sitting.tenantId,
    studentPaperId: sitting.id,
    studentId: sitting.studentId,
    paperId: sitting.paperId,
    at: paperEndsAt(sitting.startedAt, paper.totalSeconds),
  });
  return true;
}

export async function submitTimedOutSittings(now: Date = new Date()): Promise<number> {
  const papers = await prisma.paper.findMany({
    where: { timerMode: 'ENFORCED', totalSeconds: { gt: 0 } },
    select: { id: true, timerMode: true, totalSeconds: true },
  });
  if (papers.length === 0) return 0;
  const byId = new Map(papers.map((p) => [p.id, p]));

  const open = await prisma.studentPaper.findMany({
    where: { paperId: { in: [...byId.keys()] }, status: 'in_progress' },
    select: {
      id: true,
      tenantId: true,
      studentId: true,
      paperId: true,
      status: true,
      startedAt: true,
    },
    orderBy: { startedAt: 'asc' },
    take: 500,
  });

  let submitted = 0;
  for (const sitting of open) {
    try {
      if (await submitIfTimeUp(sitting, byId.get(sitting.paperId)!, now)) submitted += 1;
    } catch (err) {
      logger.error('Submitting a timed-out sitting failed', {
        studentPaperId: sitting.id,
        err: (err as Error).message,
      });
    }
  }
  if (submitted > 0) logger.info('Timed-out sittings submitted', { submitted });
  return submitted;
}
