import { academicYearOfTenant, prisma, type Prisma } from '@cwy/db';
import {
  classroomCode,
  classroomName,
  expandAssignments,
  mergeTeacherScope,
  normalizeScopeRows,
  type AssignmentInput,
  type Board,
  type Grade,
  type ScopeRow,
} from '@cwy/config';
import type { ClassroomDTO } from '@cwy/config/contracts';

type Db = typeof prisma | Prisma.TransactionClient;

export const ARCHIVED_CLASS = 'That class is from a previous academic year, so it is read-only.';

export class ClassroomError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'ClassroomError';
  }
}

export async function listClassrooms({
  tenantId,
  membershipId = null,
}: {
  tenantId: string;
  membershipId?: string | null;
}): Promise<ClassroomDTO[]> {
  const classrooms = await prisma.classroom.findMany({
    where: {
      tenantId,
      archivedAt: null,
      ...(membershipId
        ? {
            OR: [
              { teacherScope: { some: { membershipId } } },
              { classTeacherMembershipId: membershipId },
            ],
          }
        : {}),
    },
    orderBy: [{ grade: 'asc' }, { name: 'asc' }],
    select: {
      id: true,
      code: true,
      name: true,
      board: true,
      grade: true,
      section: true,
      academicYear: { select: { id: true, label: true } },
      _count: { select: { enrollments: true } },
      classTeacher: { select: { id: true, user: { select: { name: true } } } },
      teacherScope: {
        select: {
          membershipId: true,
          subjectId: true,
          unitId: true,
          subject: { select: { name: true } },
          unit: { select: { name: true } },
          membership: { select: { user: { select: { name: true } } } },
        },
      },
    },
  });

  return classrooms.map((classroom) => ({
    id: classroom.id,
    code: classroom.code,
    name: classroom.name,
    board: classroom.board,
    grade: classroom.grade,
    section: classroom.section,
    academicYear: classroom.academicYear,
    studentCount: classroom._count.enrollments,
    teacherCount: new Set(classroom.teacherScope.map((s) => s.membershipId)).size,
    scope: classroom.teacherScope.map((s) => ({
      membershipId: s.membershipId,
      teacherName: s.membership.user.name,
      subjectId: s.subjectId,
      subjectName: s.subject.name,
      unitId: s.unitId,
      unitName: s.unit?.name ?? null,
    })),
    classTeacher: classroom.classTeacher
      ? { membershipId: classroom.classTeacher.id, name: classroom.classTeacher.user.name }
      : null,
  }));
}

export async function boardsOfSchool(db: Db, tenantId: string): Promise<Set<Board> | null> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { type: true, boards: { select: { board: true } } },
  });
  if (!tenant || tenant.type !== 'SCHOOL') return null;
  return new Set(tenant.boards.map((row) => row.board));
}

export async function createClassroom({
  tenantId,
  board,
  grade,
  section = null,
}: {
  tenantId: string;
  board: Board;
  grade: Grade;
  section?: string | null;
}) {
  const schoolBoards = await boardsOfSchool(prisma, tenantId);
  if (schoolBoards && !schoolBoards.has(board)) {
    throw new ClassroomError(
      `Your school does not teach ${board}. Boards are set by CWY — contact CWY support to add one.`,
    );
  }

  const year = await academicYearOfTenant(prisma, tenantId);

  const offered = await prisma.tenantGradeOffering.findUnique({
    where: {
      tenantId_academicYearId_board_grade: {
        tenantId,
        academicYearId: year.id,
        board,
        grade,
      },
    },
    select: { id: true },
  });
  if (!offered) {
    throw new ClassroomError('Add that board and grade to the curriculum before creating a class.');
  }

  const code = classroomCode(board, grade, section);
  const existing = await prisma.classroom.findUnique({
    where: { tenantId_academicYearId_code: { tenantId, academicYearId: year.id, code } },
    select: { id: true },
  });
  if (existing) throw new ClassroomError('That class already exists this year.', 409);

  return prisma.classroom.create({
    data: {
      tenantId,
      academicYearId: year.id,
      code,
      name: classroomName(board, grade, section),
      board,
      grade,
      section,
    },
    select: { id: true, code: true, name: true, board: true, grade: true, section: true },
  });
}

export interface TeacherScopeInput {
  membershipId: string;
  subjectId: string;
  unitId: string | null;
}

export async function replaceClassroomTeacherScope({
  tenantId,
  classroomId,
  scopes,
}: {
  tenantId: string;
  classroomId: string;
  scopes: TeacherScopeInput[];
}): Promise<{ scopeCount: number; rejected: number; absorbed: number }> {
  const classroom = await prisma.classroom.findFirst({
    where: { id: classroomId, tenantId },
    select: { id: true, board: true, grade: true, academicYearId: true, archivedAt: true },
  });
  if (!classroom) throw new ClassroomError('Not found', 404);
  if (classroom.archivedAt) throw new ClassroomError(ARCHIVED_CLASS, 409);

  const staff = await prisma.tenantMembership.findMany({
    where: {
      id: { in: scopes.map((scope) => scope.membershipId) },
      tenantId,
      role: { in: ['TEACHER', 'COUNSELLOR'] },
      status: 'ACTIVE',
    },
    select: { id: true },
  });
  const staffIds = new Set(staff.map((member) => member.id));

  const subjects = await prisma.subject.findMany({
    where: {
      id: { in: scopes.map((scope) => scope.subjectId) },
      academicYearId: classroom.academicYearId,
      board: classroom.board,
      grade: classroom.grade,
    },
    select: { id: true },
  });
  const subjectIds = new Set(subjects.map((subject) => subject.id));

  const unitIds = scopes
    .map((scope) => scope.unitId)
    .filter((unitId): unitId is string => Boolean(unitId));
  const units = await prisma.unit.findMany({
    where: { id: { in: unitIds }, subjectId: { in: [...subjectIds] } },
    select: { id: true, subjectId: true },
  });
  const unitSubject = new Map(units.map((unit) => [unit.id, unit.subjectId]));

  const valid = scopes.filter(
    (scope) =>
      staffIds.has(scope.membershipId) &&
      subjectIds.has(scope.subjectId) &&
      (scope.unitId === null || unitSubject.get(scope.unitId) === scope.subjectId),
  );

  const rows = normalizeScopeRows(valid.map((scope) => ({ ...scope, classroomId })));

  await prisma.$transaction(async (tx) => {
    await tx.classroomTeacherScope.deleteMany({ where: { classroomId } });
    if (rows.length > 0) {
      await tx.classroomTeacherScope.createMany({
        data: rows.map((scope) => ({
          tenantId,
          classroomId,
          membershipId: scope.membershipId,
          subjectId: scope.subjectId,
          unitId: scope.unitId,
        })),
        skipDuplicates: true,
      });
    }
  });

  return {
    scopeCount: rows.length,
    rejected: scopes.length - valid.length,
    absorbed: valid.length - rows.length,
  };
}

export interface TeacherClassesInput {
  assignments: readonly AssignmentInput[];
  classTeacherOf?: string | null;
}

export interface ResolvedTeacherClasses {
  assignments: AssignmentInput[];
  classTeacherOf: string | null | undefined;
}

export async function resolveTeacherClasses(
  db: Db,
  tenantId: string,
  input: TeacherClassesInput,
): Promise<ResolvedTeacherClasses> {
  const classroomIds = [
    ...new Set([
      ...input.assignments.map((a) => a.classroomId),
      ...(input.classTeacherOf ? [input.classTeacherOf] : []),
    ]),
  ];
  const rooms = await db.classroom.findMany({
    where: { id: { in: classroomIds }, tenantId, archivedAt: null },
    select: { id: true, name: true, board: true, grade: true, academicYearId: true },
  });
  const roomById = new Map(rooms.map((room) => [room.id, room]));
  if (rooms.length !== classroomIds.length) {
    throw new ClassroomError('One of those classes does not exist in your school.', 404);
  }

  const subjectIds = [...new Set(input.assignments.map((a) => a.subjectId))];
  const subjects = await db.subject.findMany({
    where: { id: { in: subjectIds } },
    select: {
      id: true,
      name: true,
      board: true,
      grade: true,
      academicYearId: true,
      units: { select: { id: true } },
    },
  });
  const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));

  for (const assignment of input.assignments) {
    const room = roomById.get(assignment.classroomId)!;
    const subject = subjectById.get(assignment.subjectId);
    if (
      !subject ||
      subject.board !== room.board ||
      subject.grade !== room.grade ||
      subject.academicYearId !== room.academicYearId
    ) {
      throw new ClassroomError(`That subject is not taught in ${room.name}.`);
    }
    if (assignment.unitIds) {
      const units = new Set(subject.units.map((unit) => unit.id));
      if (!assignment.unitIds.every((unitId) => units.has(unitId))) {
        throw new ClassroomError(`One of those units is not part of ${subject.name}.`);
      }
    }
  }

  return { assignments: [...input.assignments], classTeacherOf: input.classTeacherOf };
}

export async function writeTeacherClasses(
  db: Db,
  {
    tenantId,
    membershipId,
    resolved,
    mode,
  }: {
    tenantId: string;
    membershipId: string;
    resolved: ResolvedTeacherClasses;
    mode: 'merge' | 'replace';
  },
): Promise<{ scopeCount: number; classTeacherOf: string | null | undefined }> {
  const live = { tenantId, membershipId, classroom: { archivedAt: null } };
  const existing: ScopeRow[] = await db.classroomTeacherScope.findMany({
    where: live,
    select: { classroomId: true, membershipId: true, subjectId: true, unitId: true },
  });
  const rows = mergeTeacherScope(
    existing,
    expandAssignments(membershipId, resolved.assignments),
    mode,
  );

  await db.classroomTeacherScope.deleteMany({ where: live });
  if (rows.length > 0) {
    await db.classroomTeacherScope.createMany({
      data: rows.map((row) => ({ tenantId, ...row })),
      skipDuplicates: true,
    });
  }

  const { classTeacherOf } = resolved;
  if (mode === 'replace' && classTeacherOf !== undefined) {
    await db.classroom.updateMany({
      where: {
        tenantId,
        archivedAt: null,
        classTeacherMembershipId: membershipId,
        ...(classTeacherOf ? { id: { not: classTeacherOf } } : {}),
      },
      data: { classTeacherMembershipId: null },
    });
  }
  if (classTeacherOf) {
    await db.classroom.updateMany({
      where: { id: classTeacherOf, tenantId },
      data: { classTeacherMembershipId: membershipId },
    });
  }

  return { scopeCount: rows.length, classTeacherOf };
}

export async function assertTeachable(
  db: Db,
  tenantId: string,
  membershipId: string,
  { asClassTeacher }: { asClassTeacher: boolean },
): Promise<void> {
  const member = await db.tenantMembership.findFirst({
    where: {
      id: membershipId,
      tenantId,
      status: 'ACTIVE',
      role: { in: asClassTeacher ? ['TEACHER'] : ['TEACHER', 'COUNSELLOR'] },
    },
    select: { id: true },
  });
  if (!member) {
    throw new ClassroomError(
      asClassTeacher
        ? 'Only an active teacher at your school can be a class teacher.'
        : 'Only an active teacher at your school can be given classes.',
    );
  }
}

export async function setClassTeacher({
  tenantId,
  classroomId,
  membershipId,
}: {
  tenantId: string;
  classroomId: string;
  membershipId: string | null;
}): Promise<{ classroomId: string; membershipId: string | null }> {
  const room = await prisma.classroom.findFirst({
    where: { id: classroomId, tenantId, archivedAt: null },
    select: { id: true },
  });
  if (!room) throw new ClassroomError('Not found', 404);
  if (membershipId) await assertTeachable(prisma, tenantId, membershipId, { asClassTeacher: true });

  await prisma.classroom.update({
    where: { id: classroomId },
    data: { classTeacherMembershipId: membershipId },
  });
  return { classroomId, membershipId };
}

export async function listOfferedCohorts(tenantId: string) {
  const year = await academicYearOfTenant(prisma, tenantId);
  const grades = await prisma.tenantGradeOffering.findMany({
    where: { tenantId, academicYearId: year.id },
    select: { board: true, grade: true },
    orderBy: [{ board: 'asc' }, { grade: 'asc' }],
  });
  return { academicYear: year, grades };
}
