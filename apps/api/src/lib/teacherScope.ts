import type { Request } from 'express';
import { academicYearOfTenant, prisma } from '@cwy/db';
import {
  can,
  classroomsOfYear,
  heldClassroomsFor,
  isClassTeacherOfStudent,
  readableTargetsFor,
  type HeldClassroom,
  type SittingTarget,
  type StaffReader,
  type TeacherYear,
} from '@cwy/core';
import type { Board, Grade } from '@cwy/config';
import { capabilityContext } from '../middleware/tenant';

/**
 * What a member of staff may READ about a class's work.
 *
 * A teacher's scope is per classroom, applied to results: a paper is set FOR a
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
 *
 * The class and paper rules themselves live in @cwy/core (`staffScope.ts`),
 * where the worker's review email reads them too; this file turns a request
 * into a reader and a year, and keeps the checks only a request asks.
 */

export { classroomsOfYear, type HeldClassroom, type TeacherYear };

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

/** The request's reader: who is asking, in which workspace, and how widely. */
export function readerOf(req: Request): StaffReader {
  return {
    tenantId: req.tenant!.id,
    // A whole-tenant reader acting through support has no membership here;
    // it reads every room regardless, so an empty id simply matches nothing.
    membershipId: req.membership?.id ?? '',
    userId: req.user!.id,
    wholeTenant: readsWholeTenant(req),
  };
}

/**
 * The classrooms this caller may read in a cohort — the school's current year
 * unless `year` says otherwise. See `heldClassroomsFor` in @cwy/core.
 */
export async function heldClassrooms(
  req: Request,
  filter: { board?: Board; grade?: Grade; year?: TeacherYear } = {},
): Promise<HeldClassroom[]> {
  const year = filter.year ?? (await teacherYear(req));
  if (!year) return [];
  return heldClassroomsFor(readerOf(req), { ...filter, year });
}

/** Every (paper × classroom) this caller may read. See `readableTargetsFor` in @cwy/core. */
export async function readableTargets(
  req: Request,
  filter: { board?: Board; grade?: Grade; classroomId?: string; year?: TeacherYear },
): Promise<(SittingTarget & { classroomId: string })[]> {
  const year = filter.year ?? (await teacherYear(req));
  if (!year) return [];
  return readableTargetsFor(readerOf(req), { ...filter, year });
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
