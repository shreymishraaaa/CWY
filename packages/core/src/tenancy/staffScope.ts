import { prisma, type Prisma } from '@cwy/db';
import type { Board, Grade } from '@cwy/config';
import type { SittingTarget } from '../reports/service';
import { classPapersReaching } from './roster';

export interface StaffReader {
  tenantId: string;
  membershipId: string;
  userId: string;
  wholeTenant: boolean;
}

export interface TeacherYear {
  id: string;
  label: string;
  current: boolean;
}

export function classroomsOfYear(year: TeacherYear) {
  return { academicYearId: year.id, ...(year.current ? { archivedAt: null } : {}) };
}

export interface HeldClassroom {
  id: string;
  name: string;
  board: Board;
  grade: Grade;
  subjectIds: Set<string> | null;
  subjectNames: Set<string> | null;
  studentIds: string[];
}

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
      where: {
        ownerTenantId: tenantId,
        ...classPapersReaching(
          rooms.map((r) => ({ academicYearId: year.id, board: r.board, grade: r.grade })),
        ),
      },
      select: {
        id: true,
        classroomId: true,
        classroom: { select: { academicYearId: true, board: true, grade: true } },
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
    const home = paper.classroom;
    if (!home || home.academicYearId !== year.id) continue;
    for (const room of rooms) {
      if (room.board !== home.board || room.grade !== home.grade) continue;
      if (
        (room.id === paper.classroomId && paper.createdBy === userId) ||
        holds(room, { id: paper.subjectId, name: paper.subject.name })
      ) {
        add(paper.id, room);
      }
    }
  }
  for (const sp of sat) {
    for (const room of rooms) {
      if (!room.studentIds.includes(sp.studentId)) continue;
      if (sp.paper.board !== room.board || sp.paper.grade !== room.grade) continue;
      if (holds(room, { id: sp.paper.subjectId, name: sp.paper.subject.name }))
        add(sp.paper.id, room);
    }
  }
  return [...out.values()];
}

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
