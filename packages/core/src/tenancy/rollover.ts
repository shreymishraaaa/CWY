/**
 * A school starting its next academic year — the rollover.
 *
 * CWY publishes each year's syllabus (`POST /curriculum/years` clones the tree
 * with new `key`s and the same `conceptKey`s). A school moves onto it when its
 * principal says so, not when CWY publishes: until then it keeps running last
 * year, whatever the platform's active year is.
 *
 * Starting a year copies what the school SET UP and leaves who it TAUGHT:
 *
 *   - its curriculum selection and sub-topic skips, by conceptKey
 *     (`carryOfferingsForward`, the same copier the platform used to run for
 *     every school at once — one definition of "carry a selection forward");
 *   - every live class, as a new row in the new year with the same code, name,
 *     board, grade, section and class teacher;
 *   - every teacher assignment in those classes, re-pointed at the new year's
 *     subject and unit with the same conceptKey (`mapScopesToYear`). A
 *     whole-subject assignment stays whole-subject; one whose unit no longer
 *     exists is dropped and reported rather than widened;
 *
 * and then closes the old year: every enrolment ends (`leftAt`), every old
 * class is archived. Student ACCOUNTS are not touched — their papers, reports
 * and task cards stay theirs. They simply have no class in the new year until
 * the school imports the new roster, grade by grade.
 *
 * One transaction. Every write is one bulk statement (createMany / updateMany
 * over id lists), never a statement per row, so even a large school is a
 * handful of queries — a timeout is set above Prisma's 5s default for the
 * offering copy, which reads the whole syllabus of both years.
 *
 * Idempotent: the school row is locked first and its year re-read inside the
 * transaction, so a double-click or a retry finds the school already on the
 * target year and writes nothing.
 */
import {
  academicYearOfTenant,
  carryOfferingsForward,
  isLaterYear,
  prisma,
  type Prisma,
} from '@cwy/db';
import { normalizeScopeRows, type Board, type ScopeRow } from '@cwy/config';
import type {
  AcademicYearRolloverCountsDTO,
  AcademicYearStatusDTO,
  DroppedAssignmentDTO,
  StartAcademicYearResultDTO,
} from '@cwy/config/contracts';
import { writeAudit } from './audit';

type Db = typeof prisma | Prisma.TransactionClient;

/** A refusal a caller can render. Mirrors `ClassroomError`. */
export class RolloverError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'RolloverError';
  }
}

// ── The pure part: carrying assignments into a new syllabus ─────────────────

/** One assignment in last year's class, described by what it teaches. */
export interface OldScope {
  classroomCode: string;
  classroomName: string;
  membershipId: string;
  teacherName: string;
  /** False for a teacher who has left or been suspended — not carried. */
  activeStaff: boolean;
  subjectConceptKey: string;
  subjectName: string;
  /** Null is the whole subject, and stays the whole subject. */
  unitConceptKey: string | null;
  unitName: string | null;
}

/** What the new year has, by the keys that survive a year: code and concept. */
export interface YearTargets {
  roomIdByCode: ReadonlyMap<string, string>;
  subjectIdByConcept: ReadonlyMap<string, string>;
  unitByConcept: ReadonlyMap<string, { id: string; subjectId: string }>;
}

/**
 * Re-point last year's assignments at next year's syllabus.
 *
 * By conceptKey, because that is what is the same across years — a row id
 * never is. Three ways an assignment does not survive, each reported:
 *
 *   - `subject`: the new year has no subject with that concept;
 *   - `unit`: it named a unit the new syllabus dropped. It is NOT widened to
 *     the whole subject — a teacher given Algebra only must not wake up
 *     holding all of Mathematics because a unit was renamed;
 *   - `staff`: the teacher is no longer active here.
 *
 * A class with no counterpart is not a reason here: the caller refuses the
 * whole rollover first, because a class the new year cannot hold is a
 * syllabus gap someone must fix, not an assignment to quietly lose.
 *
 * Output is normalized (`normalizeScopeRows`): duplicates collapse and a
 * whole-subject row absorbs that subject's unit rows, as everywhere else.
 */
export function mapScopesToYear(
  scopes: readonly OldScope[],
  targets: YearTargets,
): { rows: ScopeRow[]; dropped: DroppedAssignmentDTO[] } {
  const rows: ScopeRow[] = [];
  const dropped: DroppedAssignmentDTO[] = [];
  for (const scope of scopes) {
    const lost = (reason: DroppedAssignmentDTO['reason']) =>
      dropped.push({
        classroomName: scope.classroomName,
        teacherName: scope.teacherName,
        subjectName: scope.subjectName,
        unitName: scope.unitName,
        reason,
      });
    const classroomId = targets.roomIdByCode.get(scope.classroomCode);
    if (!classroomId) continue;
    if (!scope.activeStaff) {
      lost('staff');
      continue;
    }
    const subjectId = targets.subjectIdByConcept.get(scope.subjectConceptKey);
    if (!subjectId) {
      lost('subject');
      continue;
    }
    let unitId: string | null = null;
    if (scope.unitConceptKey !== null) {
      const unit = targets.unitByConcept.get(scope.unitConceptKey);
      if (!unit || unit.subjectId !== subjectId) {
        lost('unit');
        continue;
      }
      unitId = unit.id;
    }
    rows.push({ classroomId, membershipId: scope.membershipId, subjectId, unitId });
  }
  return { rows: normalizeScopeRows(rows), dropped };
}

// ── Reading the school ──────────────────────────────────────────────────────

interface YearRef {
  id: string;
  label: string;
  slug: string;
}

interface OldRoom {
  id: string;
  code: string;
  name: string;
  board: Board;
  grade: string;
  section: string | null;
  classTeacherMembershipId: string | null;
  classTeacherActive: boolean;
}

interface Plan {
  rooms: OldRoom[];
  scopes: OldScope[];
  /** "CBSE · Grade 10" for each live class whose cohort the new year lacks. */
  missingCohorts: string[];
  studentsToReimport: number;
}

const cohortLabel = (board: string, grade: string) => `${board} · ${grade}`;

/** The boards a school runs: CWY's `TenantBoard` rows, else whatever its classes run. */
async function boardsOf(db: Db, tenantId: string, yearId: string): Promise<Board[]> {
  const rows = await db.tenantBoard.findMany({ where: { tenantId }, select: { board: true } });
  if (rows.length > 0) return rows.map((row) => row.board);
  const offered = await db.tenantGradeOffering.findMany({
    where: { tenantId, academicYearId: yearId },
    select: { board: true },
  });
  return [...new Set(offered.map((row) => row.board))];
}

/** What exists now, read once for both the preview and the real thing. */
async function readPlan(db: Db, tenantId: string, from: YearRef, to: YearRef): Promise<Plan> {
  const rooms = await db.classroom.findMany({
    where: { tenantId, academicYearId: from.id, archivedAt: null },
    orderBy: { code: 'asc' },
    select: {
      id: true,
      code: true,
      name: true,
      board: true,
      grade: true,
      section: true,
      classTeacherMembershipId: true,
      classTeacher: { select: { status: true } },
      teacherScope: {
        where: { tenantId },
        select: {
          membershipId: true,
          membership: { select: { status: true, user: { select: { name: true } } } },
          subject: { select: { name: true, conceptKey: true } },
          unit: { select: { name: true, conceptKey: true } },
        },
      },
    },
  });

  const cohorts = [...new Set(rooms.map((room) => `${room.board}:${room.grade}`))];
  const taught = cohorts.length
    ? await db.subject.findMany({
        where: {
          academicYearId: to.id,
          visibility: 'GLOBAL',
          OR: cohorts.map((key) => {
            const [board, grade] = key.split(':') as [string, string];
            return { board, grade };
          }),
        },
        select: { board: true, grade: true },
        distinct: ['board', 'grade'],
      })
    : [];
  const taughtNext = new Set(taught.map((row) => `${row.board}:${row.grade}`));

  const enrolled = rooms.length
    ? await db.classroomEnrollment.findMany({
        where: { tenantId, leftAt: null, classroomId: { in: rooms.map((room) => room.id) } },
        select: { membershipId: true },
      })
    : [];

  return {
    rooms: rooms.map((room) => ({
      id: room.id,
      code: room.code,
      name: room.name,
      board: room.board,
      grade: room.grade,
      section: room.section,
      classTeacherMembershipId: room.classTeacherMembershipId,
      classTeacherActive: room.classTeacher?.status === 'ACTIVE',
    })),
    scopes: rooms.flatMap((room) =>
      room.teacherScope.map((scope) => ({
        classroomCode: room.code,
        classroomName: room.name,
        membershipId: scope.membershipId,
        teacherName: scope.membership.user.name,
        activeStaff: scope.membership.status === 'ACTIVE',
        subjectConceptKey: scope.subject.conceptKey,
        subjectName: scope.subject.name,
        unitConceptKey: scope.unit?.conceptKey ?? null,
        unitName: scope.unit?.name ?? null,
      })),
    ),
    missingCohorts: cohorts
      .filter((key) => !taughtNext.has(key))
      .map((key) => cohortLabel(...(key.split(':') as [string, string]))),
    studentsToReimport: new Set(enrolled.map((row) => row.membershipId)).size,
  };
}

/** The new year's subjects and units for the cohorts being carried, by concept. */
async function readTargets(
  db: Db,
  to: YearRef,
  rooms: readonly OldRoom[],
): Promise<Omit<YearTargets, 'roomIdByCode'>> {
  const cohorts = [...new Set(rooms.map((room) => `${room.board}:${room.grade}`))];
  if (cohorts.length === 0) return { subjectIdByConcept: new Map(), unitByConcept: new Map() };
  const subjects = await db.subject.findMany({
    where: {
      academicYearId: to.id,
      OR: cohorts.map((key) => {
        const [board, grade] = key.split(':') as [string, string];
        return { board, grade };
      }),
    },
    select: { id: true, conceptKey: true, units: { select: { id: true, conceptKey: true } } },
  });
  return {
    subjectIdByConcept: new Map(subjects.map((s) => [s.conceptKey, s.id])),
    unitByConcept: new Map(
      subjects.flatMap((s) =>
        s.units.map((unit) => [unit.conceptKey, { id: unit.id, subjectId: s.id }] as const),
      ),
    ),
  };
}

/**
 * Later years the school could start, each with whether CWY has a syllabus in
 * it for every board the school runs. A year exists for schools the moment it
 * has curriculum — activating it globally is about NEW schools, not this.
 */
async function availableYears(
  db: Db,
  tenantId: string,
  current: YearRef,
): Promise<AcademicYearStatusDTO['available']> {
  const years = await db.academicYear.findMany({
    orderBy: { slug: 'asc' },
    select: { id: true, label: true, slug: true },
  });
  const later = years.filter((year) => isLaterYear(year, current));
  if (later.length === 0) return [];
  const boards = await boardsOf(db, tenantId, current.id);
  const have = await db.subject.findMany({
    where: {
      academicYearId: { in: later.map((year) => year.id) },
      visibility: 'GLOBAL',
      board: { in: boards },
    },
    select: { academicYearId: true, board: true },
    distinct: ['academicYearId', 'board'],
  });
  return later.map((year) => {
    const missingBoards = boards.filter(
      (board) => !have.some((row) => row.academicYearId === year.id && row.board === board),
    );
    return {
      id: year.id,
      label: year.label,
      ready: boards.length > 0 && missingBoards.length === 0,
      missingBoards,
    };
  });
}

function countsOf(plan: Plan, targets: YearTargets): AcademicYearRolloverCountsDTO {
  const { rows, dropped } = mapScopesToYear(plan.scopes, targets);
  return {
    classes: plan.rooms.length,
    classTeachers: plan.rooms.filter((r) => r.classTeacherMembershipId && r.classTeacherActive)
      .length,
    teacherAssignments: rows.length,
    droppedAssignments: dropped,
    studentsToReimport: plan.studentsToReimport,
  };
}

/** `GET /tenant-admin/academic-year`: where the school is, what is next, and a dry run. */
export async function academicYearStatus(db: Db, tenantId: string): Promise<AcademicYearStatusDTO> {
  const current = await academicYearOfTenant(db, tenantId);
  const available = await availableYears(db, tenantId, current);
  const nextRow = available.find((year) => year.ready) ?? null;
  if (!nextRow) {
    return {
      current: { id: current.id, label: current.label },
      available,
      next: null,
      preview: null,
    };
  }
  const to = await db.academicYear.findUniqueOrThrow({
    where: { id: nextRow.id },
    select: { id: true, label: true, slug: true },
  });
  const plan = await readPlan(db, tenantId, current, to);
  const targets = await readTargets(db, to, plan.rooms);
  // The dry run pretends each class already exists next year, under its code.
  const roomIdByCode = new Map(plan.rooms.map((room) => [room.code, `next:${room.code}`]));
  return {
    current: { id: current.id, label: current.label },
    available,
    next: { id: to.id, label: to.label },
    preview: {
      ...countsOf(plan, { ...targets, roomIdByCode }),
      missingCohorts: plan.missingCohorts,
    },
  };
}

// ── Doing it ────────────────────────────────────────────────────────────────

export interface StartAcademicYearInput {
  tenantId: string;
  academicYearId: string;
  actor: { userId: string; membershipId?: string | null; requestId?: string | null };
}

/**
 * Move one school onto a later academic year. See the file header for what
 * moves and what does not. Throws `RolloverError` for anything a principal
 * can act on; answers `alreadyStarted` (and writes nothing) when the school is
 * already there.
 */
export async function startAcademicYear(
  input: StartAcademicYearInput,
  db: typeof prisma = prisma,
): Promise<StartAcademicYearResultDTO> {
  const { tenantId, academicYearId, actor } = input;
  return db.$transaction(
    async (tx) => {
      // Serialize two starts of the same school: the second waits here, then
      // reads the year the first one set and stops.
      await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} FOR UPDATE`;

      const from = await academicYearOfTenant(tx, tenantId);
      const to = await tx.academicYear.findUnique({
        where: { id: academicYearId },
        select: { id: true, label: true, slug: true },
      });
      if (!to) throw new RolloverError('That academic year does not exist.', 404);

      const result = (
        counts: AcademicYearRolloverCountsDTO,
        alreadyStarted: boolean,
      ): StartAcademicYearResultDTO => ({
        ...counts,
        academicYear: { id: to.id, label: to.label },
        previousYear: { id: from.id, label: from.label },
        alreadyStarted,
      });

      if (from.id === to.id) {
        return result(
          {
            classes: 0,
            classTeachers: 0,
            teacherAssignments: 0,
            droppedAssignments: [],
            studentsToReimport: 0,
          },
          true,
        );
      }
      if (!isLaterYear(to, from)) {
        throw new RolloverError(
          `Your school is already in ${from.label}. Choose a later year than that.`,
          409,
        );
      }

      const boards = await boardsOf(tx, tenantId, from.id);
      const ready = (await availableYears(tx, tenantId, from)).find((y) => y.id === to.id);
      if (!ready?.ready) {
        const missing = ready?.missingBoards.length ? ready.missingBoards : boards;
        throw new RolloverError(
          `CWY has not published the ${to.label} syllabus for ${missing.join(', ')} yet.`,
          409,
        );
      }

      const plan = await readPlan(tx, tenantId, from, to);
      if (plan.missingCohorts.length > 0) {
        throw new RolloverError(
          `${to.label} has no syllabus yet for ${plan.missingCohorts.join(', ')}, which your classes run. Ask CWY to add it, or archive those classes first.`,
          409,
        );
      }

      // 1. What the school teaches, carried by concept. Before the classes:
      //    nothing below reads it, but a class in a cohort the school does not
      //    offer is exactly what `createClassroom` refuses, so the order keeps
      //    the end state one `createClassroom` would agree with.
      await carryOfferingsForward(tx, from.id, to.id, { tenantIds: [tenantId] });

      // 2. The classes, under the same codes — what next year's import names.
      if (plan.rooms.length > 0) {
        await tx.classroom.createMany({
          data: plan.rooms.map((room) => ({
            tenantId,
            academicYearId: to.id,
            code: room.code,
            name: room.name,
            board: room.board,
            grade: room.grade,
            section: room.section,
            classTeacherMembershipId: room.classTeacherActive
              ? room.classTeacherMembershipId
              : null,
          })),
          skipDuplicates: true,
        });
      }
      const newRooms = plan.rooms.length
        ? await tx.classroom.findMany({
            where: {
              tenantId,
              academicYearId: to.id,
              code: { in: plan.rooms.map((room) => room.code) },
            },
            select: { id: true, code: true },
          })
        : [];
      const roomIdByCode = new Map(newRooms.map((room) => [room.code, room.id]));

      // 3. Who teaches what in them. Rows already there (only possible if
      //    someone set the new year up by hand) are kept, and not doubled:
      //    Postgres's unique index cannot see two whole-subject rows as equal.
      const targets = await readTargets(tx, to, plan.rooms);
      const counts = countsOf(plan, { ...targets, roomIdByCode });
      const { rows } = mapScopesToYear(plan.scopes, { ...targets, roomIdByCode });
      const existing: ScopeRow[] = newRooms.length
        ? await tx.classroomTeacherScope.findMany({
            where: { tenantId, classroomId: { in: newRooms.map((room) => room.id) } },
            select: { classroomId: true, membershipId: true, subjectId: true, unitId: true },
          })
        : [];
      const keyOf = (row: ScopeRow) =>
        `${row.classroomId}:${row.membershipId}:${row.subjectId}:${row.unitId ?? 'ALL'}`;
      const had = new Set(existing.map(keyOf));
      const fresh = normalizeScopeRows([...existing, ...rows]).filter(
        (row) => !had.has(keyOf(row)),
      );
      if (fresh.length > 0) {
        await tx.classroomTeacherScope.createMany({
          data: fresh.map((row) => ({ tenantId, ...row })),
          skipDuplicates: true,
        });
      }

      // 4. Close last year. Enrolments end rather than go: a report still
      //    needs to know who sat in 10-A when the paper was set.
      const oldRoomIds = plan.rooms.map((room) => room.id);
      const now = new Date();
      if (oldRoomIds.length > 0) {
        await tx.classroomEnrollment.updateMany({
          where: { tenantId, leftAt: null, classroomId: { in: oldRoomIds } },
          data: { leftAt: now },
        });
        await tx.classroom.updateMany({
          where: { tenantId, id: { in: oldRoomIds }, archivedAt: null },
          data: { archivedAt: now },
        });
      }

      // 5. The school is now in the new year — every "this year" read follows.
      await tx.tenant.update({ where: { id: tenantId }, data: { currentAcademicYearId: to.id } });

      await writeAudit(
        {
          // No dedicated enum value (that would be a migration); TENANT_UPDATED
          // with an `event` is how the activity log already tells settings
          // changes apart.
          action: 'TENANT_UPDATED',
          tenantId,
          actorUserId: actor.userId,
          actorMembershipId: actor.membershipId ?? null,
          requestId: actor.requestId ?? null,
          metadata: {
            event: 'ACADEMIC_YEAR_STARTED',
            from: from.label,
            to: to.label,
            classes: counts.classes,
            classTeachers: counts.classTeachers,
            teacherAssignments: counts.teacherAssignments,
            droppedAssignments: counts.droppedAssignments.length,
            studentsToReimport: counts.studentsToReimport,
          },
        },
        tx,
      );

      return result(counts, false);
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}
