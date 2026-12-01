/**
 * Submitting a sitting — what the student's Submit does, and what the paper's
 * clock does for them when a timed paper runs out (`contracts/paperClock.ts`).
 *
 * One definition for both, because a paper submitted by its clock has to end
 * exactly as one the student submitted: the open ladders closed as Pink, the
 * report generated, a class move waiting for this test started, the class's
 * numbers refreshed. The route, the exam's own reads and the worker's sweep
 * all come here.
 */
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
  /**
   * The student's board and grade, for the confidence bands. The caller's
   * membership when the student submits; read here when the clock does.
   */
  scope?: { board: Board; grade: Grade } | null;
  /** When the sitting ended — the clock's end for a timed-out paper. Now otherwise. */
  at?: Date;
}

/**
 * Submit one sitting. Returns false when it was already submitted, in which
 * case nothing else is done: the claim is atomic, so of a student's Submit, the
 * exam screen's time-up and the sweep, exactly one does the work.
 */
export async function submitSitting(input: SubmitSittingInput): Promise<boolean> {
  const { tenantId, studentPaperId, studentId } = input;
  // Atomic claim: two concurrent submits can both have read the sitting open,
  // but only one flips the row — and only that one enqueues the report.
  const claimed = await prisma.studentPaper.updateMany({
    where: { id: studentPaperId, tenantId, status: { not: 'submitted' } },
    data: { status: 'submitted', submittedAt: input.at ?? new Date() },
  });
  if (claimed.count === 0) return false;

  // Every question the student worked on becomes a card: a ladder left open
  // (wrong, tries remaining) closes as Pink. After the claim, so no attempt
  // can land behind it; before the report, so the report counts it. A
  // failure here must not strand the report, so it is logged, not thrown.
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

  // A class move staff made during this test: the report screen now counts
  // down two minutes, and the move is timed for the end of it. If the timed
  // job cannot be queued, the worker's sweep applies the move a minute late.
  const countdowns = await startClassMoveCountdown(tenantId, studentPaperId);
  for (const hold of countdowns) {
    await enqueueClassMoveApply({ tenantId, holdId: hold.id }, hold.effectiveAt).catch((err) =>
      logger.warn('Class move could not be timed; the sweep will apply it', {
        holdId: hold.id,
        err: (err as Error).message,
      }),
    );
  }

  // A new submission changes class-wide stats.
  void invalidateTeacherOverview(tenantId, input.paperId);

  // Confidence bands off the critical path: the student is waiting on a
  // redirect, not on this.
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

/** What `submitIfTimeUp` needs of a sitting. */
export interface ClockedSitting {
  id: string;
  tenantId: string;
  studentId: string;
  paperId: string;
  status: string;
  startedAt: Date;
}

/**
 * A timed sitting whose clock and grace have run out is submitted, here and
 * now — for a student who comes back to it before the sweep has. True when the
 * sitting is closed by its clock (by this call or an earlier one), so the
 * caller answers as though it were submitted.
 */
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

/**
 * The sweep: submit every timed sitting whose clock ran out with nobody on the
 * exam screen to submit it. Timed papers are few (past papers), so they are
 * found first and their open sittings read by paper — never a scan of every
 * open sitting, which drills keep open for good.
 */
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
      // One sitting must not stop the rest; the next minute tries it again.
      logger.error('Submitting a timed-out sitting failed', {
        studentPaperId: sitting.id,
        err: (err as Error).message,
      });
    }
  }
  if (submitted > 0) logger.info('Timed-out sittings submitted', { submitted });
  return submitted;
}
