import { prisma, type Prisma } from '@cwy/db';
import { CLASS_MOVE_GRACE_SECONDS } from '@cwy/config/contracts';
import { placeStudentInClassroom } from './enrolment';
import { writeAudit } from './audit';
import { classPapersReaching } from './roster';

export const SITTING_GRACE_MS = 15 * 60_000;

const APPLIED_SHOWN_MS = 10 * 60_000;

type Db = Prisma.TransactionClient | typeof prisma;

interface SittingClock {
  status: string;
  startedAt: Date;
  submittedAt: Date | null;
  paper: { totalSeconds: number };
}

export function sittingIsLive(sitting: SittingClock, now: Date): boolean {
  if (sitting.status !== 'in_progress') return false;
  const ends = sitting.startedAt.getTime() + sitting.paper.totalSeconds * 1000 + SITTING_GRACE_MS;
  return now.getTime() < ends;
}

export function classMoveDueAt(
  hold: { effectiveAt: Date | null; studentPaper: SittingClock },
  now: Date,
): Date | null {
  if (hold.effectiveAt) return hold.effectiveAt;
  const sitting = hold.studentPaper;
  if (sitting.status === 'submitted') {
    const submitted = sitting.submittedAt ?? now;
    return new Date(submitted.getTime() + CLASS_MOVE_GRACE_SECONDS * 1000);
  }
  return sittingIsLive(sitting, now) ? null : now;
}

export async function liveSittingInClasses(
  db: Db,
  args: { tenantId: string; studentUserId: string; classroomIds: string[]; now: Date },
): Promise<{ id: string; paperTitle: string } | null> {
  if (args.classroomIds.length === 0) return null;
  const leaving = await db.classroom.findMany({
    where: { tenantId: args.tenantId, id: { in: args.classroomIds } },
    select: { academicYearId: true, board: true, grade: true },
  });
  const open = await db.studentPaper.findMany({
    where: {
      tenantId: args.tenantId,
      studentId: args.studentUserId,
      status: 'in_progress',
      paper: classPapersReaching(leaving),
    },
    orderBy: { startedAt: 'desc' },
    take: 5,
    select: {
      id: true,
      status: true,
      startedAt: true,
      submittedAt: true,
      paper: { select: { title: true, totalSeconds: true } },
    },
  });
  const live = open.find((sitting) => sittingIsLive(sitting, args.now));
  return live ? { id: live.id, paperTitle: live.paper.title } : null;
}

export async function holdClassMove(
  tx: Prisma.TransactionClient,
  args: {
    tenantId: string;
    membershipId: string;
    toClassroomId: string;
    studentPaperId: string;
    requestedByUserId: string | null;
  },
): Promise<void> {
  const fields = {
    toClassroomId: args.toClassroomId,
    studentPaperId: args.studentPaperId,
    requestedByUserId: args.requestedByUserId,
    requestedAt: new Date(),
    effectiveAt: null,
    appliedAt: null,
  };
  await tx.classMoveHold.upsert({
    where: { membershipId: args.membershipId },
    create: { tenantId: args.tenantId, membershipId: args.membershipId, ...fields },
    update: fields,
  });
}

export async function cancelClassMoveHold(
  tx: Prisma.TransactionClient,
  membershipId: string,
): Promise<void> {
  await tx.classMoveHold.deleteMany({ where: { membershipId, appliedAt: null } });
}

export async function startClassMoveCountdown(
  tenantId: string,
  studentPaperId: string,
  now: Date = new Date(),
): Promise<{ id: string; effectiveAt: Date }[]> {
  const effectiveAt = new Date(now.getTime() + CLASS_MOVE_GRACE_SECONDS * 1000);
  const waiting = await prisma.classMoveHold.findMany({
    where: { tenantId, studentPaperId, appliedAt: null, effectiveAt: null },
    select: { id: true },
  });
  if (waiting.length === 0) return [];
  await prisma.classMoveHold.updateMany({
    where: { id: { in: waiting.map((hold) => hold.id) }, effectiveAt: null },
    data: { effectiveAt },
  });
  return waiting.map((hold) => ({ id: hold.id, effectiveAt }));
}

const HOLD_SELECT = {
  id: true,
  tenantId: true,
  membershipId: true,
  requestedByUserId: true,
  effectiveAt: true,
  appliedAt: true,
  toClassroom: {
    select: { id: true, name: true, board: true, grade: true, section: true, archivedAt: true },
  },
  studentPaper: {
    select: {
      id: true,
      status: true,
      startedAt: true,
      submittedAt: true,
      paper: { select: { totalSeconds: true } },
    },
  },
  membership: { select: { userId: true, status: true } },
} satisfies Prisma.ClassMoveHoldSelect;

type HoldRow = Prisma.ClassMoveHoldGetPayload<{ select: typeof HOLD_SELECT }>;

export type ClassMoveOutcome = 'applied' | 'not-due' | 'already-applied' | 'abandoned';

export async function applyClassMove(
  holdId: string,
  now: Date = new Date(),
): Promise<ClassMoveOutcome> {
  const hold = await prisma.classMoveHold.findUnique({
    where: { id: holdId },
    select: HOLD_SELECT,
  });
  if (!hold) return 'abandoned';
  return applyLoadedHold(hold, now);
}

async function applyLoadedHold(hold: HoldRow, now: Date): Promise<ClassMoveOutcome> {
  if (hold.appliedAt) return 'already-applied';
  const due = classMoveDueAt(hold, now);
  if (!due || due.getTime() > now.getTime()) return 'not-due';

  if (hold.toClassroom.archivedAt || hold.membership.status !== 'ACTIVE') {
    await prisma.classMoveHold.deleteMany({ where: { id: hold.id, appliedAt: null } });
    return 'abandoned';
  }

  return prisma.$transaction(async (tx) => {
    const claimed = await tx.classMoveHold.updateMany({
      where: { id: hold.id, appliedAt: null },
      data: { appliedAt: now },
    });
    if (claimed.count === 0) return 'already-applied';
    const placement = await placeStudentInClassroom(tx, {
      tenantId: hold.tenantId,
      membershipId: hold.membershipId,
      classroom: hold.toClassroom,
      now,
    });
    await writeAudit(
      {
        action: 'CLASSROOM_ENROLLED',
        tenantId: hold.tenantId,
        actorUserId: hold.requestedByUserId,
        targetUserId: hold.membership.userId,
        targetMembershipId: hold.membershipId,
        targetResourceId: hold.toClassroom.id,
        metadata: {
          source: 'MOVE',
          heldFor: hold.studentPaper.id,
          from: placement.leftClassroomIds,
          scopeChanged: placement.scopeChanged,
        },
      },
      tx,
    );
    return 'applied';
  });
}

export async function applyDueClassMoves(now: Date = new Date()): Promise<number> {
  const holds = await prisma.classMoveHold.findMany({
    where: { appliedAt: null },
    orderBy: { requestedAt: 'asc' },
    take: 500,
    select: HOLD_SELECT,
  });
  let applied = 0;
  for (const hold of holds) {
    if ((await applyLoadedHold(hold, now)) === 'applied') applied += 1;
  }
  return applied;
}

export async function classMoveStatusFor(
  tenantId: string,
  membershipId: string,
  now: Date = new Date(),
): Promise<
  | { status: 'none' }
  | { status: 'waiting' | 'applied'; classroomName: string }
  | { status: 'counting'; classroomName: string; effectiveAt: Date }
> {
  const hold = await prisma.classMoveHold.findFirst({
    where: { tenantId, membershipId },
    select: HOLD_SELECT,
  });
  if (!hold) return { status: 'none' };
  const classroomName = hold.toClassroom.name;
  if (hold.appliedAt) {
    return now.getTime() - hold.appliedAt.getTime() < APPLIED_SHOWN_MS
      ? { status: 'applied', classroomName }
      : { status: 'none' };
  }
  const outcome = await applyLoadedHold(hold, now);
  if (outcome === 'applied' || outcome === 'already-applied') {
    return { status: 'applied', classroomName };
  }
  if (outcome === 'abandoned') return { status: 'none' };
  const due = classMoveDueAt(hold, now);
  return due
    ? { status: 'counting', classroomName, effectiveAt: due }
    : { status: 'waiting', classroomName };
}
