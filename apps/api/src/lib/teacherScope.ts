import type { Request } from 'express';
import { academicYearOfTenant, prisma } from '@cwy/db';
import { can, isClassTeacherOfStudent, type SittingTarget } from '@cwy/core';
import type { Board, Grade } from '@cwy/config';
import { capabilityContext } from '../middleware/tenant';

/**
 * What a member of staff may READ about a class's work.
 *
 * The rule is AGENTS.md rule 5, applied to results: a paper is set FOR a
 * classroom, and read by its author, that classroom's teachers of that
 * subject, and the school admin. So every report a teacher opens is a
 * (paper × classroom) pair, and the caller must hold the paper's subject IN
 * THAT CLASSROOM. Holding it in 10-A says nothing about 10-B.
 *
 * Subjects are matched by id OR name. A seeded paper's subject is one academic
 * year's row, and a class can run another year's; the existing paper guard in
 * the teacher router falls back to the name for the same reason.
 *
 * "Reads everything" is a capability, not a role name: whoever holds
 * `read:tenant-students` here (a school admin, or a platform operator inside an
 * audited support action) reads every class in THIS workspace and no other.
 *
 * The class teacher is the one widening, and it is a relationship to a ROOM,
 * not a role: the class teacher of 10-A reads every subject's work in 10-A —
 * at a parents' evening they answer for all of it — and in 10-B, where they may
 * take Mathematics only, they read Mathematics only.
 */

export function readsWholeTenant(req: Request): boolean {
  return can(capabilityContext(req), 'read:tenant-students');
}

/**
 * The academic year a teacher-console read is about.
 *
 * The school's current year unless the caller asked for another (`?year=`) —
 * or named a classroom, which carries its own year, so a link into last
 * year's class report keeps working without the client also passing the year.
 * Null for a year that does not exist.
 *
 * Only the current year is writable. A previous year's classes are archived
 * and their enrolments ended when the school started the next one; reading
 * them is how a teacher goes back for last year's papers.
 */
export interface TeacherYear {
  id: string;
  label: string;
  current: boolean;
}

export async function teacherYear(
  req: Request,
  query: { year?: string; classroomId?: string } = {},
): Promise<TeacherYear | null> {
  const tenantId = req.tenant!.id;
  const current = await academicYearOfTenant(prisma, tenantId);
  let yearId = query.year;
  if (!yearId && query.classroomId) {
    const room = await prisma.classroom.findFirst({
      where: { id: query.classroomId, tenantId },
      select: { academicYearId: true },
    });
    yearId = room?.academicYearId;
  }
  if (!yearId || yearId === current.id) {
    return { id: current.id, label: current.label, current: true };
  }
  const year = await prisma.academicYear.findUnique({
    where: { id: yearId },
    select: { id: true, label: true },
  });
  return year ? { ...year, current: false } : null;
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
 * The classrooms this caller may read in a cohort, with what they hold in each.
 *
 * One academic year at a time — the school's current one unless `year` says
 * otherwise. In a previous year the enrolments have all ended (`leftAt`), so
 * "who was in the class" reads every enrolment rather than the open ones.
 */
export async function heldClassrooms(
  req: Request,
  filter: { board?: Board; grade?: Grade; year?: TeacherYear } = {},
): Promise<HeldClassroom[]> {
  const tenantId = req.tenant!.id;
  const whole = readsWholeTenant(req);
  const year = filter.year ?? (await teacherYear(req));
  if (!year) return [];
  const rooms = await prisma.classroom.findMany({
    where: {
      tenantId,
      ...classroomsOfYear(year),
      ...(filter.board ? { board: filter.board } : {}),
      ...(filter.grade ? { grade: filter.grade } : {}),
      ...(whole
        ? {}
        : {
            OR: [
              { teacherScope: { some: { tenantId, membershipId: req.membership!.id } } },
              { classTeacherMembershipId: req.membership!.id },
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
        where: { tenantId, membershipId: req.membership!.id },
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
    const everySubject = whole || room.classTeacherMembershipId === req.membership!.id;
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
 * Every (paper × classroom) this caller may read in a cohort.
 *
 * A class paper is listed for its own class even before anyone sits it — the
 * teacher set it and wants to see it fill up. A seeded board paper reaches a
 * cohort rather than a class, so it is listed for a class only once someone in
 * that class has started it.
 */
export async function readableTargets(
  req: Request,
  filter: { board?: Board; grade?: Grade; classroomId?: string; year?: TeacherYear },
): Promise<(SittingTarget & { classroomId: string })[]> {
  const tenantId = req.tenant!.id;
  const { classroomId, year, ...cohort } = filter;
  const rooms = (await heldClassrooms(req, { ...cohort, year })).filter(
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
      paper.createdBy === req.user!.id ||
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
 * May the caller read this paper as this classroom sat it?
 *
 * The paper must be visible in this workspace, the classroom must be this
 * workspace's and of the paper's cohort, and a paper set for a class is read
 * only for that class. Then: a whole-tenant reader, the class's class teacher,
 * the paper's author, or someone holding its subject in the class.
 *
 * An archived classroom still answers: it is last year's, and its reports are
 * exactly what a teacher goes back to a previous year to read. Nothing here
 * writes, so read-only needs no further check.
 */
export async function canReadPaperClass(
  req: Request,
  paperId: string,
  classroomId: string,
): Promise<boolean> {
  const tenantId = req.tenant!.id;
  const [paper, room] = await Promise.all([
    prisma.paper.findFirst({
      where: { id: paperId, OR: [{ visibility: 'GLOBAL' }, { ownerTenantId: tenantId }] },
      select: {
        board: true,
        grade: true,
        classroomId: true,
        createdBy: true,
        subjectId: true,
        subject: { select: { name: true } },
      },
    }),
    prisma.classroom.findFirst({
      where: { id: classroomId, tenantId },
      select: {
        board: true,
        grade: true,
        classTeacherMembershipId: true,
        teacherScope: {
          where: { tenantId, membershipId: req.membership!.id },
          select: { subjectId: true, subject: { select: { name: true } } },
        },
      },
    }),
  ]);
  if (!paper || !room) return false;
  if (paper.board !== room.board || paper.grade !== room.grade) return false;
  if (paper.classroomId && paper.classroomId !== classroomId) return false;
  if (readsWholeTenant(req)) return true;
  if (room.classTeacherMembershipId === req.membership!.id) return true;
  if (paper.classroomId && paper.createdBy === req.user!.id) return true;
  return room.teacherScope.some(
    (s) => s.subjectId === paper.subjectId || s.subject.name === paper.subject.name,
  );
}

/**
 * The subjects the caller may read for ONE student, or null for all of them.
 *
 * The student themselves, a whole-tenant reader and the child's class teacher
 * see everything. A subject teacher sees what they hold in the classes that
 * child is enrolled in — so the child's Mathematics teacher does not get their
 * English marks.
 */
export async function subjectsReadableForStudent(
  req: Request,
  studentId: string,
): Promise<Set<string> | null> {
  if (req.user!.id === studentId || readsWholeTenant(req)) return null;
  const tenantId = req.tenant!.id;
  if (await isClassTeacherOfStudent(tenantId, req.membership!.id, studentId)) return null;
  const scope = await prisma.classroomTeacherScope.findMany({
    where: {
      tenantId,
      membershipId: req.membership!.id,
      classroom: {
        tenantId,
        archivedAt: null,
        enrollments: {
          some: { tenantId, leftAt: null, membership: { tenantId, userId: studentId } },
        },
      },
    },
    select: { subject: { select: { name: true } } },
  });
  return new Set(scope.map((s) => s.subject.name));
}

/** The class a student is enrolled in for a cohort, if any. */
export async function classroomOfStudent(
  tenantId: string,
  studentId: string,
  board: Board,
  grade: Grade,
): Promise<{ id: string; section: string | null } | null> {
  const enrolment = await prisma.classroomEnrollment.findFirst({
    where: {
      tenantId,
      leftAt: null,
      membership: { tenantId, userId: studentId },
      classroom: { tenantId, archivedAt: null, board, grade },
    },
    orderBy: { enrolledAt: 'desc' },
    select: { classroom: { select: { id: true, section: true } } },
  });
  return enrolment?.classroom ?? null;
}
