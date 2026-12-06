/**
 * What a member of staff may READ about a class's work.
 *
 * A teacher's scope is per classroom, applied to results: a paper is set FOR a
 * classroom, and read by its author, that classroom's teachers of that
 * subject, and the school admin. So every report a teacher opens is a
 * (paper × classroom) pair, and the reader must hold the paper's subject IN
 * THAT CLASSROOM. Holding it in 10-A says nothing about 10-B.
 *
 * Subjects are matched by id OR name. A seeded paper's subject is one academic
 * year's row, and a class can run another year's; the existing paper guard in
 * the teacher router falls back to the name for the same reason.
 *
 * The class teacher is the one widening, and it is a relationship to a ROOM,
 * not a role: the class teacher of 10-A reads every subject's work in 10-A —
 * at a parents' evening they answer for all of it — and in 10-B, where they may
 * take Mathematics only, they read Mathematics only.
 *
 * Here rather than in the API because two callers ask it: a teacher's request
 * (apps/api `lib/teacherScope.ts` builds the reader from the request) and the
 * worker's daily review email, which must name exactly the answers that
 * teacher's review queue would show — a second copy of this rule would drift
 * from the first, and the email would point at answers the queue hides.
 */

import { prisma, type Prisma } from '@cwy/db';
import type { Board, Grade } from '@cwy/config';
import type { SittingTarget } from '../reports/service';

/** Who is reading, already resolved — the request's job, or the worker's. */
export interface StaffReader {
  tenantId: string;
  membershipId: string;
  userId: string;
  /**
   * Holds `read:tenant-students` here — a school admin, or a platform operator
   * inside an audited support action — and so reads every class in THIS
   * workspace and no other.
   */
  wholeTenant: boolean;
}

/**
 * The academic year a teacher-console read is about. Only the current year is
 * writable; a previous year's classes are archived and their enrolments ended
 * when the school started the next one, and reading them is how a teacher goes
 * back for last year's papers.
 */
export interface TeacherYear {
  id: string;
  label: string;
  current: boolean;
}

/**
 * The classroom filter for one year: the year's rooms, and — in the current
 * year only — just the live ones. Last year's are all archived by then, and
 * reading them is the point.
 */
export function classroomsOfYear(year: TeacherYear) {
  return { academicYearId: year.id, ...(year.current ? { archivedAt: null } : {}) };
}

export interface HeldClassroom {
  id: string;
  name: string;
  board: Board;
  grade: Grade;
  /** Null for a whole-tenant reader or this room's class teacher: every subject. */
  subjectIds: Set<string> | null;
  subjectNames: Set<string> | null;
  studentIds: string[];
}

/**
 * The classrooms this reader may read in a cohort, with what they hold in each.
 *
 * One academic year at a time. In a previous year the enrolments have all
 * ended (`leftAt`), so "who was in the class" reads every enrolment rather
 * than the open ones.
 */
export async function heldClassroomsFor(
  reader: StaffReader,
  filter: { board?: Board; grade?: Grade; year: TeacherYear },
): Promise<HeldClassroom[]> {
  const { tenantId, membershipId, wholeTenant } = reader;
  const { year } = filter;
  const rooms = await prisma.classroom.findMany({
    where: {
      tenantId,
      ...classroomsOfYear(year),
      ...(filter.board ? { board: filter.board } : {}),
      ...(filter.grade ? { grade: filter.grade } : {}),
      ...(wholeTenant
        ? {}
        : {
            OR: [
              { teacherScope: { some: { tenantId, membershipId } } },
              { classTeacherMembershipId: membershipId },
            ],
          }),
    },
    orderBy: [{ grade: 'asc' }, { code: 'asc' }],
    select: {
      id: true,
      name: true,
      board: true,
      grade: true,
      classTeacherMembershipId: true,
      teacherScope: {
        where: { tenantId, membershipId },
        select: { subjectId: true, subject: { select: { name: true } } },
      },
      enrollments: {
        where: {
          tenantId,
          ...(year.current ? { leftAt: null } : {}),
          membership: { tenantId, status: 'ACTIVE', role: 'STUDENT' },
        },
        select: { membership: { select: { userId: true } } },
      },
    },
  });
  return rooms.map((room) => {
    const everySubject = wholeTenant || room.classTeacherMembershipId === membershipId;
    return {
      id: room.id,
      name: room.name,
      board: room.board,
      grade: room.grade,
      subjectIds: everySubject ? null : new Set(room.teacherScope.map((s) => s.subjectId)),
      subjectNames: everySubject ? null : new Set(room.teacherScope.map((s) => s.subject.name)),
      studentIds: room.enrollments.map((e) => e.membership.userId),
    };
  });
}

const holds = (room: HeldClassroom, subject: { id: string; name: string }) =>
  room.subjectIds === null ||
  room.subjectIds.has(subject.id) ||
  room.subjectNames!.has(subject.name);

/**
 * Every (paper × classroom) this reader may read in a cohort.
 *
 * A class paper is listed for its own class even before anyone sits it — the
 * teacher set it and wants to see it fill up. A seeded board paper reaches a
 * cohort rather than a class, so it is listed for a class only once someone in
 * that class has started it.
 */
export async function readableTargetsFor(
  reader: StaffReader,
  filter: { board?: Board; grade?: Grade; classroomId?: string; year: TeacherYear },
): Promise<(SittingTarget & { classroomId: string })[]> {
  const { tenantId, userId } = reader;
  const { classroomId, year, ...cohort } = filter;
  const rooms = (await heldClassroomsFor(reader, { ...cohort, year })).filter(
    (room) => !classroomId || room.id === classroomId,
  );
  if (rooms.length === 0) return [];

  const enrolled = [...new Set(rooms.flatMap((r) => r.studentIds))];
  const [setForClass, sat] = await Promise.all([
    prisma.paper.findMany({
      where: { ownerTenantId: tenantId, classroomId: { in: rooms.map((r) => r.id) } },
      select: {
        id: true,
        classroomId: true,
        createdBy: true,
        subjectId: true,
        subject: { select: { name: true } },
      },
    }),
    enrolled.length
      ? prisma.studentPaper.findMany({
          where: {
            tenantId,
            studentId: { in: enrolled },
            paper: {
              ...cohort,
              classroomId: null,
              OR: [{ visibility: 'GLOBAL' }, { ownerTenantId: tenantId }],
            },
          },
          distinct: ['paperId', 'studentId'],
          select: {
            studentId: true,
            paper: {
              select: {
                id: true,
                board: true,
                grade: true,
                subjectId: true,
                subject: { select: { name: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
  ]);

  const out = new Map<string, SittingTarget & { classroomId: string }>();
  const add = (paperId: string, room: HeldClassroom) =>
    out.set(`${paperId}:${room.id}`, { paperId, classroomId: room.id });

  for (const paper of setForClass) {
    const room = rooms.find((r) => r.id === paper.classroomId);
    if (!room) continue;
    if (
      paper.createdBy === userId ||
      holds(room, { id: paper.subjectId, name: paper.subject.name })
    ) {
      add(paper.id, room);
    }
  }
  for (const sp of sat) {
    for (const room of rooms) {
      if (!room.studentIds.includes(sp.studentId)) continue;
      // A board paper reaches a cohort; it is this class's only if it is this
      // class's cohort — a child who also sat a Grade 12 paper does not put it
      // on the Grade 10 class's list.
      if (sp.paper.board !== room.board || sp.paper.grade !== room.grade) continue;
      if (holds(room, { id: sp.paper.subjectId, name: sp.paper.subject.name }))
        add(sp.paper.id, room);
    }
  }
  return [...out.values()];
}

/**
 * The sittings whose flagged answers a reader may review: each readable paper,
 * as sat by the students of the class it was read for. Pure, so the API's
 * queue and the worker's review email build the clause the same way.
 */
export function answerReviewWhere(
  tenantId: string,
  rooms: readonly Pick<HeldClassroom, 'id' | 'studentIds'>[],
  targets: readonly { paperId: string; classroomId: string }[],
): Prisma.StudentPaperWhereInput {
  const students = new Map(rooms.map((room) => [room.id, room.studentIds]));
  return {
    tenantId,
    OR: targets.map((target) => ({
      paperId: target.paperId,
      studentId: { in: students.get(target.classroomId) ?? [] },
    })),
  };
}

/** `answerReviewWhere` for a reader the caller already resolved. */
export async function answerReviewScopeFor(
  reader: StaffReader,
  year: TeacherYear,
): Promise<Prisma.StudentPaperWhereInput> {
  if (reader.wholeTenant) return { tenantId: reader.tenantId };
  const [rooms, targets] = await Promise.all([
    heldClassroomsFor(reader, { year }),
    readableTargetsFor(reader, { year }),
  ]);
  return answerReviewWhere(reader.tenantId, rooms, targets);
}
