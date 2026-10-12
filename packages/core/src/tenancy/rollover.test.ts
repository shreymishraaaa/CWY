/**
 * Starting a school's next year: the concept mapping as a pure function, and
 * the whole rollover against an in-memory stand-in for the tables it touches —
 * so "running it twice converges" is tested without a database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OldScope, YearTargets } from './rollover';

// ── The fake school ─────────────────────────────────────────────────────────

interface Year {
  id: string;
  label: string;
  slug: string;
}
interface Room {
  id: string;
  tenantId: string;
  academicYearId: string;
  code: string;
  name: string;
  board: string;
  grade: string;
  section: string | null;
  classTeacherMembershipId: string | null;
  archivedAt: Date | null;
}
interface Scope {
  tenantId: string;
  classroomId: string;
  membershipId: string;
  subjectId: string;
  unitId: string | null;
}
interface Enrolment {
  tenantId: string;
  classroomId: string;
  membershipId: string;
  leftAt: Date | null;
}
interface Subject {
  id: string;
  academicYearId: string;
  board: string;
  grade: string;
  name: string;
  conceptKey: string;
  visibility: 'GLOBAL';
  units: { id: string; name: string; conceptKey: string }[];
}

const OLD: Year = { id: 'y26', label: '2026-27', slug: '2026-27' };
const NEW: Year = { id: 'y27', label: '2027-28', slug: '2027-28' };

const db = {
  years: [] as Year[],
  tenantYear: 'y26',
  rooms: [] as Room[],
  scopes: [] as Scope[],
  enrolments: [] as Enrolment[],
  subjects: [] as Subject[],
  staff: new Map<string, { status: string; name: string }>(),
  audits: 0,
  carries: 0,
};

const inList = (value: string, filter: unknown) =>
  filter === undefined ||
  (typeof filter === 'string' ? value === filter : (filter as { in: string[] }).in.includes(value));

function subjectMatches(s: Subject, where: Record<string, unknown>): boolean {
  if (!inList(s.academicYearId, where.academicYearId)) return false;
  if (!inList(s.board, where.board)) return false;
  const or = where.OR as { board: string; grade: string }[] | undefined;
  return !or || or.some((c) => c.board === s.board && c.grade === s.grade);
}

const unitById = (id: string | null) =>
  db.subjects.flatMap((s) => s.units).find((unit) => unit.id === id) ?? null;

const tx = {
  $queryRaw: async () => [],
  academicYear: {
    findUnique: async ({ where }: { where: { id: string } }) =>
      db.years.find((y) => y.id === where.id) ?? null,
    findUniqueOrThrow: async ({ where }: { where: { id: string } }) =>
      db.years.find((y) => y.id === where.id)!,
    findMany: async () => [...db.years].sort((a, b) => a.slug.localeCompare(b.slug)),
  },
  tenantBoard: { findMany: async () => [{ board: 'CBSE' }] },
  tenantGradeOffering: { findMany: async () => [] },
  subject: {
    findMany: async ({ where }: { where: Record<string, unknown> }) =>
      db.subjects.filter((s) => subjectMatches(s, where)),
  },
  classroom: {
    findMany: async ({ where }: { where: Record<string, unknown> }) =>
      db.rooms
        .filter(
          (r) =>
            r.tenantId === where.tenantId &&
            r.academicYearId === where.academicYearId &&
            (where.archivedAt !== null || r.archivedAt === null) &&
            inList(r.code, where.code),
        )
        .map((r) => ({
          ...r,
          classTeacher: r.classTeacherMembershipId
            ? { status: db.staff.get(r.classTeacherMembershipId)?.status ?? 'ACTIVE' }
            : null,
          teacherScope: db.scopes
            .filter((s) => s.classroomId === r.id)
            .map((s) => {
              const subject = db.subjects.find((x) => x.id === s.subjectId)!;
              const member = db.staff.get(s.membershipId)!;
              return {
                membershipId: s.membershipId,
                membership: { status: member.status, user: { name: member.name } },
                subject: { name: subject.name, conceptKey: subject.conceptKey },
                unit: unitById(s.unitId),
              };
            }),
        })),
    createMany: async ({ data }: { data: Omit<Room, 'id' | 'archivedAt'>[] }) => {
      for (const row of data) {
        const clash = db.rooms.some(
          (r) =>
            r.tenantId === row.tenantId &&
            r.academicYearId === row.academicYearId &&
            r.code === row.code,
        );
        if (!clash)
          db.rooms.push({ ...row, id: `${row.academicYearId}:${row.code}`, archivedAt: null });
      }
      return { count: data.length };
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: { id: { in: string[] } };
      data: Partial<Room>;
    }) => {
      const hit = db.rooms.filter((r) => where.id.in.includes(r.id) && r.archivedAt === null);
      for (const r of hit) Object.assign(r, data);
      return { count: hit.length };
    },
  },
  classroomEnrollment: {
    findMany: async ({ where }: { where: { classroomId: { in: string[] } } }) =>
      db.enrolments.filter(
        (e) => e.leftAt === null && where.classroomId.in.includes(e.classroomId),
      ),
    updateMany: async ({
      where,
      data,
    }: {
      where: { classroomId: { in: string[] } };
      data: { leftAt: Date };
    }) => {
      const hit = db.enrolments.filter(
        (e) => e.leftAt === null && where.classroomId.in.includes(e.classroomId),
      );
      for (const e of hit) e.leftAt = data.leftAt;
      return { count: hit.length };
    },
  },
  classroomTeacherScope: {
    findMany: async ({ where }: { where: { classroomId: { in: string[] } } }) =>
      db.scopes.filter((s) => where.classroomId.in.includes(s.classroomId)),
    createMany: async ({ data }: { data: Scope[] }) => {
      db.scopes.push(...data);
      return { count: data.length };
    },
  },
  tenant: {
    update: async ({ data }: { data: { currentAcademicYearId: string } }) => {
      db.tenantYear = data.currentAcademicYearId;
    },
  },
};

vi.mock('@cwy/db', () => ({
  prisma: { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) },
  academicYearOfTenant: async () => db.years.find((y) => y.id === db.tenantYear)!,
  isLaterYear: (a: { slug: string }, b: { slug: string }) => a.slug.localeCompare(b.slug) > 0,
  carryOfferingsForward: async () => {
    db.carries += 1;
    return { schools: 1 };
  },
}));
vi.mock('./audit', () => ({
  writeAudit: async () => {
    db.audits += 1;
  },
}));

const { mapScopesToYear, startAcademicYear, academicYearStatus, RolloverError } =
  await import('./rollover');

function subject(year: Year, slug: string, units: string[]): Subject {
  const concept = `cbse.10.${slug}`;
  return {
    id: `${year.id}:${slug}`,
    academicYearId: year.id,
    board: 'CBSE',
    grade: 'TEN',
    name: slug,
    conceptKey: concept,
    visibility: 'GLOBAL',
    units: units.map((unit) => ({
      id: `${year.id}:${slug}.${unit}`,
      name: unit,
      conceptKey: `${concept}.${unit}`,
    })),
  };
}

beforeEach(() => {
  db.years = [OLD, NEW];
  db.tenantYear = OLD.id;
  db.subjects = [
    subject(OLD, 'maths', ['algebra', 'geometry']),
    subject(OLD, 'science', ['physics']),
    // Next year: Geometry is gone from Mathematics, everything else carries.
    subject(NEW, 'maths', ['algebra']),
    subject(NEW, 'science', ['physics']),
  ];
  db.staff = new Map([
    ['m-priya', { status: 'ACTIVE', name: 'Priya' }],
    ['m-ravi', { status: 'ACTIVE', name: 'Ravi' }],
    ['m-gone', { status: 'SUSPENDED', name: 'Gone' }],
  ]);
  const room = (code: string, classTeacher: string | null): Room => ({
    id: `y26:${code}`,
    tenantId: 't1',
    academicYearId: OLD.id,
    code,
    name: code.toUpperCase(),
    board: 'CBSE',
    grade: 'TEN',
    section: code.slice(-1),
    classTeacherMembershipId: classTeacher,
    archivedAt: null,
  });
  db.rooms = [room('cbse-grade-10_a', 'm-priya'), room('cbse-grade-10_b', null)];
  db.scopes = [
    // Whole of Mathematics in A: stays whole.
    {
      tenantId: 't1',
      classroomId: 'y26:cbse-grade-10_a',
      membershipId: 'm-priya',
      subjectId: 'y26:maths',
      unitId: null,
    },
    // Geometry only in B: the unit is gone next year, so it is dropped.
    {
      tenantId: 't1',
      classroomId: 'y26:cbse-grade-10_b',
      membershipId: 'm-ravi',
      subjectId: 'y26:maths',
      unitId: 'y26:maths.geometry',
    },
    // Physics in B: carries as Physics.
    {
      tenantId: 't1',
      classroomId: 'y26:cbse-grade-10_b',
      membershipId: 'm-ravi',
      subjectId: 'y26:science',
      unitId: 'y26:science.physics',
    },
    // A teacher who has left: dropped.
    {
      tenantId: 't1',
      classroomId: 'y26:cbse-grade-10_a',
      membershipId: 'm-gone',
      subjectId: 'y26:science',
      unitId: null,
    },
  ];
  db.enrolments = [
    { tenantId: 't1', classroomId: 'y26:cbse-grade-10_a', membershipId: 's1', leftAt: null },
    { tenantId: 't1', classroomId: 'y26:cbse-grade-10_a', membershipId: 's2', leftAt: null },
    { tenantId: 't1', classroomId: 'y26:cbse-grade-10_b', membershipId: 's3', leftAt: null },
  ];
  db.audits = 0;
  db.carries = 0;
});

// ── mapScopesToYear ─────────────────────────────────────────────────────────

describe('mapScopesToYear', () => {
  const targets: YearTargets = {
    roomIdByCode: new Map([['10a', 'new-a']]),
    subjectIdByConcept: new Map([
      ['cbse.10.maths', 'new-maths'],
      ['cbse.10.science', 'new-science'],
    ]),
    unitByConcept: new Map([
      ['cbse.10.maths.algebra', { id: 'new-algebra', subjectId: 'new-maths' }],
      ['cbse.10.science.physics', { id: 'new-physics', subjectId: 'new-science' }],
    ]),
  };
  const scope = (over: Partial<OldScope>): OldScope => ({
    classroomCode: '10a',
    classroomName: '10-A',
    membershipId: 'm1',
    teacherName: 'Priya',
    activeStaff: true,
    subjectConceptKey: 'cbse.10.maths',
    subjectName: 'Mathematics',
    unitConceptKey: null,
    unitName: null,
    ...over,
  });

  it('keeps a whole-subject assignment whole', () => {
    const { rows, dropped } = mapScopesToYear([scope({})], targets);
    expect(rows).toEqual([
      { classroomId: 'new-a', membershipId: 'm1', subjectId: 'new-maths', unitId: null },
    ]);
    expect(dropped).toEqual([]);
  });

  it('re-points a unit by its concept', () => {
    const { rows } = mapScopesToYear(
      [scope({ unitConceptKey: 'cbse.10.maths.algebra', unitName: 'Algebra' })],
      targets,
    );
    expect(rows[0]?.unitId).toBe('new-algebra');
  });

  it('drops — never widens — a unit the new syllabus lost', () => {
    const { rows, dropped } = mapScopesToYear(
      [scope({ unitConceptKey: 'cbse.10.maths.geometry', unitName: 'Geometry' })],
      targets,
    );
    expect(rows).toEqual([]);
    expect(dropped).toEqual([
      expect.objectContaining({ reason: 'unit', unitName: 'Geometry', subjectName: 'Mathematics' }),
    ]);
  });

  it('drops a subject the new year does not have, and a teacher who has left', () => {
    const { rows, dropped } = mapScopesToYear(
      [
        scope({ subjectConceptKey: 'cbse.10.latin', subjectName: 'Latin' }),
        scope({ activeStaff: false }),
      ],
      targets,
    );
    expect(rows).toEqual([]);
    expect(dropped.map((d) => d.reason)).toEqual(['subject', 'staff']);
  });

  it('does not let a unit of one subject attach under another with the same concept tail', () => {
    const { dropped } = mapScopesToYear(
      [scope({ unitConceptKey: 'cbse.10.science.physics', unitName: 'Physics' })],
      targets,
    );
    expect(dropped[0]?.reason).toBe('unit');
  });

  it('lets a whole-subject row absorb the same teacher’s unit rows', () => {
    const { rows } = mapScopesToYear(
      [scope({ unitConceptKey: 'cbse.10.maths.algebra' }), scope({})],
      targets,
    );
    expect(rows).toEqual([
      { classroomId: 'new-a', membershipId: 'm1', subjectId: 'new-maths', unitId: null },
    ]);
  });
});

// ── startAcademicYear ───────────────────────────────────────────────────────

const start = () =>
  startAcademicYear({
    tenantId: 't1',
    academicYearId: NEW.id,
    actor: { userId: 'u-admin', membershipId: 'm-admin' },
  });

describe('startAcademicYear', () => {
  it('copies classes, class teachers and mapped assignments, then closes last year', async () => {
    const result = await start();

    expect(result).toMatchObject({
      alreadyStarted: false,
      classes: 2,
      classTeachers: 1,
      teacherAssignments: 2,
      studentsToReimport: 3,
      academicYear: { label: '2027-28' },
      previousYear: { label: '2026-27' },
    });
    expect(result.droppedAssignments.map((d) => d.reason).sort()).toEqual(['staff', 'unit']);

    const next = db.rooms.filter((r) => r.academicYearId === NEW.id);
    expect(next.map((r) => r.code).sort()).toEqual(['cbse-grade-10_a', 'cbse-grade-10_b']);
    expect(next.find((r) => r.code === 'cbse-grade-10_a')?.classTeacherMembershipId).toBe(
      'm-priya',
    );
    const nextScopes = db.scopes.filter((s) => next.some((r) => r.id === s.classroomId));
    expect(nextScopes).toEqual([
      {
        tenantId: 't1',
        classroomId: 'y27:cbse-grade-10_a',
        membershipId: 'm-priya',
        subjectId: 'y27:maths',
        unitId: null,
      },
      {
        tenantId: 't1',
        classroomId: 'y27:cbse-grade-10_b',
        membershipId: 'm-ravi',
        subjectId: 'y27:science',
        unitId: 'y27:science.physics',
      },
    ]);

    expect(db.rooms.filter((r) => r.academicYearId === OLD.id).every((r) => r.archivedAt)).toBe(
      true,
    );
    expect(db.enrolments.every((e) => e.leftAt)).toBe(true);
    expect(db.tenantYear).toBe(NEW.id);
    expect(db.carries).toBe(1);
    expect(db.audits).toBe(1);
  });

  it('converges: a second start writes nothing', async () => {
    await start();
    const snapshot = JSON.stringify({ rooms: db.rooms, scopes: db.scopes, e: db.enrolments });

    const again = await start();

    expect(again.alreadyStarted).toBe(true);
    expect(again.classes).toBe(0);
    expect(JSON.stringify({ rooms: db.rooms, scopes: db.scopes, e: db.enrolments })).toBe(snapshot);
    expect(db.carries).toBe(1);
    expect(db.audits).toBe(1);
  });

  it('refuses a year whose syllabus lacks a cohort the school has classes in', async () => {
    db.subjects = db.subjects.filter((s) => s.academicYearId !== NEW.id);
    db.subjects.push({ ...subject(NEW, 'maths', []), grade: 'TWELVE' });

    await expect(start()).rejects.toBeInstanceOf(RolloverError);
    expect(db.tenantYear).toBe(OLD.id);
    expect(db.rooms.every((r) => r.archivedAt === null)).toBe(true);
  });

  it('refuses an earlier year', async () => {
    db.tenantYear = NEW.id;
    await expect(
      startAcademicYear({
        tenantId: 't1',
        academicYearId: OLD.id,
        actor: { userId: 'u', membershipId: null },
      }),
    ).rejects.toThrow(/later year/);
  });

  it('previews the same counts it would write', async () => {
    const status = await academicYearStatus(tx as never, 't1');
    expect(status.next).toEqual({ id: NEW.id, label: '2027-28' });
    expect(status.preview).toMatchObject({
      classes: 2,
      classTeachers: 1,
      teacherAssignments: 2,
      studentsToReimport: 3,
      missingCohorts: [],
    });
    // A dry run: nothing moved.
    expect(db.tenantYear).toBe(OLD.id);
    expect(db.rooms).toHaveLength(2);
  });
});
