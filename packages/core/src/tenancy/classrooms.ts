/**
 * Classrooms, and who teaches what in them.
 *
 * One implementation, two consoles. A school admin runs this against their own
 * school; a platform super admin runs the same thing against the first-party
 * workspace, where CWY's own teachers take CWY's own students. The two are the
 * same job — a class is a board and a grade, and a teacher reaches it by holding
 * a subject in it — so a second copy in the platform router would be two sets of
 * validation rules for one rule, drifting the first time either was touched.
 *
 * What stays in the routers: the capability check, the audit event, and the
 * envelope. What lives here: everything that decides whether a write is legal,
 * because that is the part both callers must agree on exactly.
 */

import { getActiveAcademicYear, prisma } from '@cwy/db';
import { classroomCode, classroomName, type Board, type Grade } from '@cwy/config';
import type { ClassroomDTO } from '@cwy/config/contracts';

/** A refusal a caller can render. Mirrors `ProvisioningError` in apps/api. */
export class ClassroomError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'ClassroomError';
  }
}

/**
 * The classrooms of one workspace.
 *
 * `membershipId` narrows to the classes that membership actually teaches, which
 * is what a teacher sees. An admin passes nothing and sees all of them.
 */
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
      ...(membershipId ? { teacherScope: { some: { membershipId } } } : {}),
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
      // The scope rows ARE the teacher list: a teacher is on this class because
      // they hold a subject in it, not as a separate fact.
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
      // Null unit is the whole subject — the UI says so rather than showing a
      // blank cell.
      unitName: s.unit?.name ?? null,
    })),
  }));
}

/**
 * Create one classroom in the active academic year.
 *
 * The board·grade must be one the workspace has SELECTED. That check is why a
 * platform operator cannot invent a Class 12 class in a workspace that does not
 * run Class 12 either — the absence propagates from the curriculum selection
 * rather than being re-litigated on every screen that shows a grade.
 *
 * Name and code are derived, never accepted: the code is what a roster import
 * names, and a hand-typed one is free to disagree with the grade it claims.
 */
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
  const year = await getActiveAcademicYear(prisma);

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

/**
 * Replace who teaches this classroom, and what.
 *
 * One row per (teacher, subject, unit); a null unit means the whole subject,
 * which is not the same as listing every unit — "all of Mathematics" has to keep
 * meaning all of it when next year's syllabus adds one.
 *
 * Replace-in-full rather than diff: the form submits the complete intended set,
 * and a diff would need the client's view of current state to be fresh, which on
 * a page someone left open it is not.
 */
export async function replaceClassroomTeacherScope({
  tenantId,
  classroomId,
  scopes,
}: {
  tenantId: string;
  classroomId: string;
  scopes: TeacherScopeInput[];
}): Promise<{ scopeCount: number; rejected: number; absorbed: number }> {
  // Tenant is part of the lookup, not a check afterwards: a classroom id from
  // another workspace is never found at all.
  const classroom = await prisma.classroom.findFirst({
    where: { id: classroomId, tenantId },
    select: { id: true, board: true, grade: true, academicYearId: true },
  });
  if (!classroom) throw new ClassroomError('Not found', 404);

  // Every membership must be staff IN THIS TENANT. Filtering rather than
  // trusting the ids is what stops a crafted request assigning a teacher from
  // another school — which would hand them this school's entire roster.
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

  // A subject must belong to this classroom's own cohort and year. Without this
  // a teacher could be scoped to Class 12 Mathematics inside a Class 10
  // classroom, and every downstream "may they read this paper" check would agree
  // with it.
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

  // A unit must sit under the subject it is paired with, for the same reason.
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

  // "All of Mathematics" absorbs "Algebra". Holding both says nothing the first
  // does not, and the pair reads as a narrower scope than it is — the unit rows
  // look like the answer to "which parts", when the null row has already
  // answered "all of them". Normalized here rather than in the form, because the
  // API is what the next client will call too.
  const wholeSubject = new Set(
    valid
      .filter((scope) => scope.unitId === null)
      .map((scope) => `${scope.membershipId}:${scope.subjectId}`),
  );
  // Deduplicated here as well, and not by `skipDuplicates`: the unique index
  // does not constrain the whole-subject rows at all, because Postgres treats
  // their NULL unit as distinct from every other NULL. Two identical "all of
  // Mathematics" rows would both insert and both render.
  const rows = [
    ...new Map(
      valid
        .filter(
          (scope) =>
            scope.unitId === null || !wholeSubject.has(`${scope.membershipId}:${scope.subjectId}`),
        )
        .map((scope) => [
          `${scope.membershipId}:${scope.subjectId}:${scope.unitId ?? 'ALL'}`,
          scope,
        ]),
    ).values(),
  ];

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

/**
 * The board·grade pairs a workspace runs this year.
 *
 * What every classroom, teacher and roster dropdown is populated from — a cohort
 * the workspace has not selected cannot be given a class.
 */
export async function listOfferedCohorts(tenantId: string) {
  const year = await getActiveAcademicYear(prisma);
  const grades = await prisma.tenantGradeOffering.findMany({
    where: { tenantId, academicYearId: year.id },
    select: { board: true, grade: true },
    orderBy: [{ board: 'asc' }, { grade: 'asc' }],
  });
  return { academicYear: year, grades };
}
