import { academicYearOfTenant, Prisma, prisma, type StaffEmailKind } from '@cwy/db';
import { isInternalEmail, isoWeekKey, istDayKey, logger } from '@cwy/config';
import { answerReviewScopeFor } from '@cwy/core';
import { mailFailuresIn, mailHourKey } from '@cwy/utilities';
import { sendStaffEmail, type StaffMail } from '../lib/email';
import {
  classWeeklyMail,
  mailFailureMail,
  reviewWaitingMail,
  schoolCreatedMail,
  schoolWeeklyMail,
} from './staffMailContent';

/**
 * Staff mail: a teacher's review reminder, a class teacher's and a principal's
 * Monday summaries, and the platform super admins' alerts.
 *
 * The rule from `notifications.ts` holds here too, on `StaffEmail`: each email
 * is CLAIMED on its dedupe key before it is sent, so a cron re-tick, a retried
 * job or a second worker loses the race on the unique index and sends nothing.
 * Keys lead with the tenant (or `platform`) and end with the day or week, never
 * the time of the attempt.
 *
 * Only active people at active schools, and only at a real address: a
 * school-issued placeholder (`isInternalEmail`) can receive nothing.
 */

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const HOUR_MS = 3_600_000;

const reachable = (email: string | null | undefined): email is string =>
  Boolean(email) && !isInternalEmail(email);

const firstNameOf = (user: { firstName: string | null; name: string | null }) =>
  user.firstName ?? user.name?.split(/\s+/)[0] ?? null;

/**
 * Claim, send, record. Never throws for a failed send — one bad address must
 * not stop a batch — and a FAILED row is not retried, exactly like a
 * student's notification: the next run's email is the next chance.
 */
async function claimAndSend({
  tenantId,
  userId,
  kind,
  dedupeKey,
  to,
  firstName,
  mail,
  recordFailure,
}: {
  tenantId: string | null;
  userId: string;
  kind: StaffEmailKind;
  dedupeKey: string;
  to: string;
  firstName: string | null;
  mail: StaffMail;
  recordFailure?: boolean;
}): Promise<'sent' | 'skipped' | 'failed'> {
  let claimId: string;
  try {
    claimId = (
      await prisma.staffEmail.create({
        data: { tenantId, userId, kind, subject: mail.subject, dedupeKey },
        select: { id: true },
      })
    ).id;
  } catch (err) {
    // Someone else already owns this email.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return 'skipped';
    }
    throw err;
  }

  try {
    await sendStaffEmail({ claimId, to, firstName, mail, recordFailure });
    await prisma.staffEmail.update({
      where: { id: claimId },
      data: { status: 'SENT', sentAt: new Date() },
    });
    return 'sent';
  } catch (err) {
    logger.warn('Staff email failed', {
      kind,
      userId,
      err: err instanceof Error ? err.message : String(err),
    });
    await prisma.staffEmail.update({ where: { id: claimId }, data: { status: 'FAILED' } });
    return 'failed';
  }
}

// ───────────────────────── A teacher: answers waiting ─────────────────────────

/**
 * Daily: each teacher with flagged answers waiting in their review queue.
 *
 * "Their queue" is the queue's own rule, `answerReviewScopeFor` in @cwy/core —
 * the same clause `GET /answer-reviews` builds — so the count in the email is
 * the count on the screen the button opens.
 */
export async function processReviewDigest(now: Date = new Date()): Promise<number> {
  // Only workspaces with anything waiting: most have nothing, and the
  // per-teacher scope is the expensive part.
  const waiting = await prisma.studentPaper.findMany({
    where: {
      tenant: { status: 'ACTIVE' },
      attempts: { some: { reviewReason: { not: null }, isCorrect: null } },
    },
    distinct: ['tenantId'],
    select: { tenantId: true },
  });

  const day = istDayKey(now);
  let sent = 0;
  for (const { tenantId } of waiting) {
    const current = await academicYearOfTenant(prisma, tenantId);
    const year = { id: current.id, label: current.label, current: true };
    const teachers = await prisma.tenantMembership.findMany({
      where: { tenantId, role: 'TEACHER', status: 'ACTIVE' },
      select: {
        id: true,
        userId: true,
        user: { select: { email: true, name: true, firstName: true } },
      },
    });

    for (const teacher of teachers) {
      if (!reachable(teacher.user.email)) continue;
      const scope = await answerReviewScopeFor(
        { tenantId, membershipId: teacher.id, userId: teacher.userId, wholeTenant: false },
        year,
      );
      if (Array.isArray(scope.OR) && scope.OR.length === 0) continue;

      const pending = await prisma.attempt.findMany({
        where: { reviewReason: { not: null }, isCorrect: null, studentPaper: scope },
        orderBy: { createdAt: 'asc' },
        select: {
          createdAt: true,
          studentPaper: { select: { paper: { select: { title: true } } } },
        },
      });
      if (pending.length === 0) continue;

      const byTitle = new Map<string, number>();
      for (const row of pending) {
        const title = row.studentPaper.paper.title;
        byTitle.set(title, (byTitle.get(title) ?? 0) + 1);
      }
      const outcome = await claimAndSend({
        tenantId,
        userId: teacher.userId,
        kind: 'REVIEW_WAITING',
        dedupeKey: `${tenantId}:review-waiting:${teacher.id}:${day}`,
        to: teacher.user.email,
        firstName: firstNameOf(teacher.user),
        mail: reviewWaitingMail({
          total: pending.length,
          byPaper: [...byTitle]
            .map(([title, count]) => ({ title, count }))
            .sort((a, b) => b.count - a.count),
          oldestDays: Math.floor((now.getTime() - pending[0]!.createdAt.getTime()) / DAY_MS),
        }),
      });
      if (outcome === 'sent') sent += 1;
    }
  }
  logger.info('Review reminders sent', { teachers: sent });
  return sent;
}

// ───────────────────────── A class teacher: the class's week ─────────────────────────

/**
 * Monday: each class teacher, about the class they look after — who sat the
 * week's papers, who sat nothing, and who has the most Pink answers. A class
 * with no papers set and none sat has nothing to say, and says nothing.
 */
export async function processClassWeekly(now: Date = new Date()): Promise<number> {
  const since = new Date(now.getTime() - WEEK_MS);
  const week = isoWeekKey(now);
  const rooms = await prisma.classroom.findMany({
    where: {
      archivedAt: null,
      tenant: { status: 'ACTIVE' },
      classTeacher: { status: 'ACTIVE', role: 'TEACHER' },
    },
    select: {
      id: true,
      tenantId: true,
      name: true,
      classTeacher: {
        select: {
          id: true,
          userId: true,
          user: { select: { email: true, name: true, firstName: true } },
        },
      },
      enrollments: {
        where: { leftAt: null, membership: { status: 'ACTIVE', role: 'STUDENT' } },
        select: { membership: { select: { userId: true, user: { select: { name: true } } } } },
      },
    },
  });

  let sent = 0;
  for (const room of rooms) {
    const teacher = room.classTeacher!;
    if (!reachable(teacher.user.email)) continue;
    const students = room.enrollments.map((e) => ({
      id: e.membership.userId,
      name: e.membership.user.name ?? 'A student',
    }));
    if (students.length === 0) continue;
    const ids = students.map((student) => student.id);

    const [papers, sittings, pinks] = await Promise.all([
      prisma.paper.findMany({
        where: {
          classroomId: room.id,
          ownerTenantId: room.tenantId,
          createdAt: { gte: since },
          withdrawnAt: null,
        },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          title: true,
          studentPapers: {
            where: { tenantId: room.tenantId, studentId: { in: ids }, submittedAt: { not: null } },
            distinct: ['studentId'],
            select: { studentId: true },
          },
        },
      }),
      prisma.studentPaper.findMany({
        where: { tenantId: room.tenantId, studentId: { in: ids }, submittedAt: { gte: since } },
        distinct: ['studentId'],
        select: { studentId: true },
      }),
      prisma.questionResult.findMany({
        where: {
          finalBin: 'PINK',
          studentPaper: {
            tenantId: room.tenantId,
            studentId: { in: ids },
            submittedAt: { gte: since },
          },
        },
        select: { studentPaper: { select: { studentId: true } } },
      }),
    ]);
    if (papers.length === 0 && sittings.length === 0) continue;

    const sat = new Set(sittings.map((row) => row.studentId));
    const pinkBy = new Map<string, number>();
    for (const row of pinks) {
      const id = row.studentPaper.studentId;
      pinkBy.set(id, (pinkBy.get(id) ?? 0) + 1);
    }
    const nameOf = new Map(students.map((student) => [student.id, student.name]));

    const outcome = await claimAndSend({
      tenantId: room.tenantId,
      userId: teacher.userId,
      kind: 'CLASS_WEEKLY',
      dedupeKey: `${room.tenantId}:class-weekly:${room.id}:${teacher.id}:${week}`,
      to: teacher.user.email,
      firstName: firstNameOf(teacher.user),
      mail: classWeeklyMail({
        className: room.name,
        studentCount: students.length,
        satAny: sat.size,
        papersSet: papers.map((paper) => ({
          title: paper.title,
          submitted: paper.studentPapers.length,
        })),
        notSat: students
          .filter((student) => !sat.has(student.id))
          .map((student) => student.name)
          .sort((a, b) => a.localeCompare(b)),
        mostPink: [...pinkBy]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([id, pink]) => ({ name: nameOf.get(id) ?? 'A student', pink })),
      }),
    });
    if (outcome === 'sent') sent += 1;
  }
  logger.info('Class weekly summaries sent', { classes: sent });
  return sent;
}

// ───────────────────────── A principal: the school's week ─────────────────────────

/** Below this share of a class sitting a paper in a week, it is "falling behind". */
const BEHIND_BELOW = 0.5;

/**
 * Monday: each school admin, about their school — papers set, papers sat,
 * and the classes where fewest students sat anything.
 */
export async function processSchoolWeekly(now: Date = new Date()): Promise<number> {
  const since = new Date(now.getTime() - WEEK_MS);
  const week = isoWeekKey(now);
  const schools = await prisma.tenant.findMany({
    where: { type: 'SCHOOL', status: 'ACTIVE' },
    select: { id: true, name: true },
  });

  let sent = 0;
  for (const school of schools) {
    const admins = await prisma.tenantMembership.findMany({
      where: { tenantId: school.id, role: 'SCHOOL_ADMIN', status: 'ACTIVE' },
      select: {
        id: true,
        userId: true,
        user: { select: { email: true, name: true, firstName: true } },
      },
    });
    const recipients = admins.filter((admin) => reachable(admin.user.email));
    if (recipients.length === 0) continue;

    const [rooms, papersSet, sittings] = await Promise.all([
      prisma.classroom.findMany({
        where: { tenantId: school.id, archivedAt: null },
        orderBy: [{ grade: 'asc' }, { name: 'asc' }],
        select: {
          name: true,
          enrollments: {
            where: { leftAt: null, membership: { status: 'ACTIVE', role: 'STUDENT' } },
            select: { membership: { select: { userId: true } } },
          },
        },
      }),
      prisma.paper.count({
        where: {
          ownerTenantId: school.id,
          classroomId: { not: null },
          createdAt: { gte: since },
          withdrawnAt: null,
        },
      }),
      prisma.studentPaper.findMany({
        where: { tenantId: school.id, submittedAt: { gte: since } },
        select: { studentId: true },
      }),
    ]);
    const students = new Set(
      rooms.flatMap((room) => room.enrollments.map((e) => e.membership.userId)),
    );
    if (students.size === 0) continue;
    const active = new Set(sittings.map((row) => row.studentId));

    const behind = rooms
      .map((room) => {
        const ids = room.enrollments.map((e) => e.membership.userId);
        return {
          className: room.name,
          students: ids.length,
          active: ids.filter((id) => active.has(id)).length,
        };
      })
      .filter((row) => row.students > 0 && row.active / row.students < BEHIND_BELOW)
      .sort((a, b) => a.active / a.students - b.active / b.students)
      .slice(0, 5);

    const mail = schoolWeeklyMail({
      schoolName: school.name,
      classCount: rooms.length,
      studentCount: students.size,
      papersSet,
      sittings: sittings.length,
      activeStudents: [...students].filter((id) => active.has(id)).length,
      behind,
    });
    for (const admin of recipients) {
      const outcome = await claimAndSend({
        tenantId: school.id,
        userId: admin.userId,
        kind: 'SCHOOL_WEEKLY',
        dedupeKey: `${school.id}:school-weekly:${admin.id}:${week}`,
        to: admin.user.email!,
        firstName: firstNameOf(admin.user),
        mail,
      });
      if (outcome === 'sent') sent += 1;
    }
  }
  logger.info('School weekly summaries sent', { admins: sent });
  return sent;
}

// ───────────────────────── Platform super admins ─────────────────────────

async function superAdmins() {
  const users = await prisma.user.findMany({
    where: { platformRole: 'PLATFORM_SUPER_ADMIN' },
    select: { id: true, email: true, name: true, firstName: true },
  });
  return users.filter((user): user is typeof user & { email: string } => reachable(user.email));
}

/**
 * Every quarter hour: tell the super admins about email that failed to send,
 * at most once for each hour it failed in. The last hour is read as well as
 * this one, so failures just before the hour turned are not missed.
 *
 * If the sender itself is broken this alert cannot arrive either — it goes
 * out the same way. That case is the API's start-up check (`checkMailSender`)
 * to shout about; this one catches the rest: a bad address, an exhausted
 * quota, Resend refusing for a while.
 */
export async function processMailHealth(now: Date = new Date()): Promise<number> {
  const hours = [mailHourKey(new Date(now.getTime() - HOUR_MS)), mailHourKey(now)];
  const admins = await superAdmins();
  let sent = 0;
  for (const hour of hours) {
    const { count, last } = await mailFailuresIn(hour);
    if (count === 0) continue;
    for (const admin of admins) {
      const outcome = await claimAndSend({
        tenantId: null,
        userId: admin.id,
        kind: 'MAIL_FAILURE',
        dedupeKey: `platform:mail-failure:${hour}:${admin.id}`,
        to: admin.email,
        firstName: firstNameOf(admin),
        mail: mailFailureMail({ failed: count, hourKey: hour, last }),
        // Its own failure is not counted, or it would alert about itself.
        recordFailure: false,
      });
      if (outcome === 'sent') sent += 1;
    }
  }
  return sent;
}

/** A school was created: tell every super admin, once each. */
export async function processSchoolCreated(tenantId: string): Promise<number> {
  const school = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: {
      name: true,
      slug: true,
      boards: { select: { board: true }, orderBy: { board: 'asc' } },
      memberships: {
        where: { role: 'SCHOOL_ADMIN' },
        orderBy: { createdAt: 'asc' },
        take: 1,
        select: { user: { select: { name: true, email: true } } },
      },
    },
  });
  if (!school) return 0;
  const firstAdmin = school.memberships[0]?.user;
  const mail = schoolCreatedMail({
    schoolName: school.name,
    slug: school.slug,
    boards: school.boards.map((row) => row.board),
    admin: firstAdmin?.email ? { name: firstAdmin.name, email: firstAdmin.email } : null,
  });

  let sent = 0;
  for (const admin of await superAdmins()) {
    const outcome = await claimAndSend({
      tenantId: null,
      userId: admin.id,
      kind: 'SCHOOL_CREATED',
      dedupeKey: `platform:school-created:${tenantId}:${admin.id}`,
      to: admin.email,
      firstName: firstNameOf(admin),
      mail,
    });
    if (outcome === 'sent') sent += 1;
  }
  return sent;
}
