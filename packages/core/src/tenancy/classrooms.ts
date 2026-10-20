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

/**
 * An archived class is a previous year's: the record of who taught it and who
 * sat in it. Its assignments are history, so nothing rewrites them.
 */
export const ARCHIVED_CLASS = 'That class is from a previous academic year, so it is read-only.';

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
 * `membershipId` narrows to the classes that membership actually teaches — a
 * subject held in it, or being its class teacher — which is what a teacher
 * sees. An admin passes nothing and sees all of them.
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
    classTeacher: classroom.classTeacher
      ? { membershipId: classroom.classTeacher.id, name: classroom.classTeacher.user.name }
      : null,
  }));
}

/**
 * The boards a SCHOOL may run, or null for a workspace that follows the whole
 * tree (the first-party one — see `followsWholeTree` in @cwy/db's offerings).
 *
 * `TenantBoard` is set by CWY when the school is created and changed only by a
 * platform operator, so this is the answer to "may this school have a CBSE
 * class at all" — asked before "does it run CBSE Grade 10 this year".
 */
export async function boardsOfSchool(db: Db, tenantId: string): Promise<Set<Board> | null> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { type: true, boards: { select: { board: true } } },
  });
  if (!tenant || tenant.type !== 'SCHOOL') return null;
  return new Set(tenant.boards.map((row) => row.board));
}

/**
 * Create one classroom in the workspace's own academic year.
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
  // The board first, and separately: a school runs only the boards CWY set it
  // up with. The grade-offering check below would usually catch this too, but
  // only because the curriculum route refuses foreign boards — this states the
  // rule where a classroom is made rather than relying on that.
  const schoolBoards = await boardsOfSchool(prisma, tenantId);
  if (schoolBoards && !schoolBoards.has(board)) {
    throw new ClassroomError(
      `Your school does not teach ${board}. Boards are set by CWY — contact CWY support to add one.`,
    );
  }

  // The school's own year: one still running last year makes last year's
  // classes until its principal starts the new one.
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
    select: { id: true, board: true, grade: true, academicYearId: true, archivedAt: true },
  });
  if (!classroom) throw new ClassroomError('Not found', 404);
  if (classroom.archivedAt) throw new ClassroomError(ARCHIVED_CLASS, 409);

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

  // "All of Mathematics" absorbs "Algebra", and duplicates go — by the one rule
  // the per-teacher editor below uses too (scopeRows.ts). Normalized here rather
  // than in the form, because the API is what the next client will call too.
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

// ── One teacher's classes ───────────────────────────────────────────────────
//
// The same table as above, edited from the other side: "what does Priya teach,
// and which class does she look after". It lets the person adding a teacher say
// it in the same breath, and lets the staff page correct it later. Scope still
// lives ONLY in ClassroomTeacherScope (and the class teacher only on
// Classroom) — this writes there, through the same normalization.
//
// Strict where the classroom editor is lenient. That one drops a row it cannot
// honour and reports a count, because its form lists rows the server sent it.
// This one is typed by a person adding a colleague, and silently dropping half
// of what they typed would leave a teacher who cannot see their class and
// nobody who knows why — so any invalid row refuses the whole request.

export interface TeacherClassesInput {
  assignments: readonly AssignmentInput[];
  /** Undefined leaves the class teacher alone; null clears it; an id sets it. */
  classTeacherOf?: string | null;
}

/** What `resolveTeacherClasses` proved legal, ready to write. */
export interface ResolvedTeacherClasses {
  assignments: AssignmentInput[];
  classTeacherOf: string | null | undefined;
}

/**
 * Check a teacher's classes against THIS tenant before anything is written.
 *
 * Separate from the write so a caller creating the teacher can validate first
 * and create second — a typo in a unit must not leave behind a teacher with no
 * classes and a temporary password already shown.
 */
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
  // Tenant and year are part of the lookup: a classroom id from another school,
  // or an archived class, is not found at all.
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
    // The subject must be this classroom's own cohort and year — Class 12
    // Mathematics inside a Class 10 room would be agreed with by every
    // downstream "may they read this paper" check.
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

/**
 * Write one teacher's classes, inside the caller's transaction.
 *
 * `merge` adds to what they already hold (a teacher just created — or attached
 * from another school — keeps anything they had here). `replace` makes the
 * submitted set the whole answer, which is what the staff page's editor sends.
 *
 * Class teacher: in `replace`, the teacher is class teacher of exactly the room
 * named (or none); in `merge`, that room is added and others are left alone. A
 * room has one class teacher, so naming one here takes it from whoever had it.
 */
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
  // Live classes only. An archived class's rows are history — the record of who
  // taught it — and no form shows them, so no form's "complete set" can mean
  // to delete them.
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
        // Live classes only, like the scope rows above: last year's class
        // teacher stays on last year's (archived) class.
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

/**
 * Take one staff member out of a workspace, inside the caller's transaction.
 *
 * They give up every live class they take or look after — through
 * `writeTeacherClasses` with an empty answer, so a class card stops listing a
 * teacher who has gone — and the membership ends as `LEFT`. Nothing is
 * deleted: the papers they set, the archived classes they taught and the audit
 * trail all still name them, and re-adding the same email restores the
 * membership rather than failing on it (see `createStaff`).
 *
 * The caller has already loaded the membership WITH the tenant and decided the
 * caller may remove it; this only performs the removal.
 */
export async function removeStaffMember(
  db: Db,
  { tenantId, membershipId }: { tenantId: string; membershipId: string },
): Promise<{ releasedScopeRows: number }> {
  const released = await db.classroomTeacherScope.count({
    where: { tenantId, membershipId, classroom: { archivedAt: null } },
  });
  await writeTeacherClasses(db, {
    tenantId,
    membershipId,
    resolved: { assignments: [], classTeacherOf: null },
    mode: 'replace',
  });
  await db.tenantMembership.updateMany({
    where: { id: membershipId, tenantId },
    data: { status: 'LEFT', leftAt: new Date() },
  });
  return { releasedScopeRows: released };
}

/**
 * Must this membership be someone a class can be given to?
 *
 * Staff IN THIS TENANT and active — the check that stops a crafted id handing a
 * teacher from another school this school's roster. A class teacher must be a
 * TEACHER: the role manages a roster and resets passwords, which a counsellor
 * deliberately does not.
 */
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

/**
 * Set or clear one classroom's class teacher — the classroom card's control.
 */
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

/**
 * The board·grade pairs a workspace runs this year.
 *
 * What every classroom, teacher and roster dropdown is populated from — a cohort
 * the workspace has not selected cannot be given a class.
 */
export async function listOfferedCohorts(tenantId: string) {
  const year = await academicYearOfTenant(prisma, tenantId);
  const grades = await prisma.tenantGradeOffering.findMany({
    where: { tenantId, academicYearId: year.id },
    select: { board: true, grade: true },
    orderBy: [{ board: 'asc' }, { grade: 'asc' }],
  });
  return { academicYear: year, grades };
}
