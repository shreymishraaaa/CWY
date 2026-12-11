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

export { classroomsOfYear, type HeldClassroom, type TeacherYear };

export function readsWholeTenant(req: Request): boolean {
  return can(capabilityContext(req), 'read:tenant-students');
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

export function readerOf(req: Request): StaffReader {
  return {
    tenantId: req.tenant!.id,
    membershipId: req.membership?.id ?? '',
    userId: req.user!.id,
    wholeTenant: readsWholeTenant(req),
  };
}

export async function heldClassrooms(
  req: Request,
  filter: { board?: Board; grade?: Grade; year?: TeacherYear } = {},
): Promise<HeldClassroom[]> {
  const year = filter.year ?? (await teacherYear(req));
  if (!year) return [];
  return heldClassroomsFor(readerOf(req), { ...filter, year });
}

export async function readableTargets(
  req: Request,
  filter: { board?: Board; grade?: Grade; classroomId?: string; year?: TeacherYear },
): Promise<(SittingTarget & { classroomId: string })[]> {
  const year = filter.year ?? (await teacherYear(req));
  if (!year) return [];
  return readableTargetsFor(readerOf(req), { ...filter, year });
}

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
        classroom: { select: { academicYearId: true } },
        createdBy: true,
        subjectId: true,
        subject: { select: { name: true } },
      },
    }),
    prisma.classroom.findFirst({
      where: { id: classroomId, tenantId },
      select: {
        academicYearId: true,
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
  if (paper.classroom && paper.classroom.academicYearId !== room.academicYearId) return false;
  if (readsWholeTenant(req)) return true;
  if (room.classTeacherMembershipId === req.membership!.id) return true;
  if (paper.classroomId === classroomId && paper.createdBy === req.user!.id) return true;
  return room.teacherScope.some(
    (s) => s.subjectId === paper.subjectId || s.subject.name === paper.subject.name,
  );
}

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
