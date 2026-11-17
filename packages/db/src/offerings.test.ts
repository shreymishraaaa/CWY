/**
 * A topic CWY adds reaches the schools that follow its board·grade — and the
 * first topic of a grade CWY did not teach before reaches every school on the
 * board, with the grade. Against an in-memory stand-in for the queries
 * `offerChapterToFollowers` makes.
 */
import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { offerChapterToFollowers } from './offerings';

const YEAR = 'y2026';
const OLD_YEAR = 'y2025';

interface Tenant {
  id: string;
  type: 'SCHOOL' | 'FIRST_PARTY';
  currentAcademicYearId: string | null;
  boards: string[];
}
interface GradeOffering {
  tenantId: string;
  academicYearId: string;
  board: string;
  grade: string;
}
interface Topic {
  id: string;
  visibility: 'GLOBAL' | 'TENANT';
  subject: { academicYearId: string; board: string; grade: string };
}

function fakeDb(state: { tenants: Tenant[]; gradeOfferings: GradeOffering[]; topics: Topic[] }) {
  const chapterOfferings: { tenantId: string; topicId: string }[] = [];
  const sameCohort = (a: Topic['subject'], b: Topic['subject']) =>
    a.academicYearId === b.academicYearId && a.board === b.board && a.grade === b.grade;
  const db = {
    topic: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        state.topics.find((t) => t.id === where.id) ?? null,
      count: async ({ where }: { where: { visibility: string; subject: Topic['subject'] } }) =>
        state.topics.filter(
          (t) => t.visibility === where.visibility && sameCohort(t.subject, where.subject),
        ).length,
    },
    academicYear: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ isActive: where.id === YEAR }),
    },
    tenant: {
      findMany: async ({
        where,
      }: {
        where: {
          boards: { some: { board: string } };
          OR: { type?: string; currentAcademicYearId?: string | null }[];
        };
      }) =>
        state.tenants
          .filter((t) => t.boards.includes(where.boards.some.board))
          .filter((t) =>
            where.OR.some(
              (c) =>
                (c.type === undefined || c.type === t.type) &&
                (c.currentAcademicYearId === undefined ||
                  c.currentAcademicYearId === t.currentAcademicYearId),
            ),
          )
          .map((t) => ({ id: t.id })),
    },
    tenantGradeOffering: {
      createMany: async ({ data }: { data: GradeOffering[] }) => {
        for (const row of data) {
          const exists = state.gradeOfferings.some(
            (o) =>
              o.tenantId === row.tenantId &&
              o.academicYearId === row.academicYearId &&
              o.board === row.board &&
              o.grade === row.grade,
          );
          if (!exists) state.gradeOfferings.push(row);
        }
        return { count: data.length };
      },
      findMany: async ({ where }: { where: Omit<GradeOffering, 'tenantId'> }) =>
        state.gradeOfferings
          .filter(
            (o) =>
              o.academicYearId === where.academicYearId &&
              o.board === where.board &&
              o.grade === where.grade,
          )
          .map((o) => ({ tenantId: o.tenantId })),
    },
    tenantChapterOffering: {
      createMany: async ({ data }: { data: { tenantId: string; topicId: string }[] }) => {
        chapterOfferings.push(...data);
        return { count: data.length };
      },
    },
  };
  return { db: db as unknown as PrismaClient, chapterOfferings };
}

const school = (id: string, boards: string[], year: string | null = YEAR): Tenant => ({
  id,
  type: 'SCHOOL',
  currentAcademicYearId: year,
  boards,
});
const topic = (id: string, grade: string, board = 'CBSE'): Topic => ({
  id,
  visibility: 'GLOBAL',
  subject: { academicYearId: YEAR, board, grade },
});

describe('offerChapterToFollowers', () => {
  it('gives a grade new to CWY to every school on its board, with its first topic', async () => {
    const state = {
      tenants: [
        school('cbse_school', ['CBSE']),
        school('both_boards', ['CBSE', 'ICSE']),
        school('icse_school', ['ICSE']),
        school('last_year', ['CBSE'], OLD_YEAR),
        { id: 'cwy', type: 'FIRST_PARTY' as const, currentAcademicYearId: null, boards: ['CBSE'] },
      ],
      // Onboarded with Grade 10 only — Grade 6 did not exist then.
      gradeOfferings: [
        { tenantId: 'cbse_school', academicYearId: YEAR, board: 'CBSE', grade: 'TEN' },
      ],
      topics: [topic('g6_fractions', 'G6')],
    };
    const { db, chapterOfferings } = fakeDb(state);

    expect(await offerChapterToFollowers(db, 'g6_fractions')).toBe(3);
    const gotGrade = state.gradeOfferings.filter((o) => o.grade === 'G6').map((o) => o.tenantId);
    expect(gotGrade.sort()).toEqual(['both_boards', 'cbse_school', 'cwy']);
    expect(chapterOfferings.map((c) => c.tenantId).sort()).toEqual([
      'both_boards',
      'cbse_school',
      'cwy',
    ]);
  });

  it('does not give a later topic to a school that unticked the grade', async () => {
    const state = {
      tenants: [school('runs_g6', ['CBSE']), school('dropped_g6', ['CBSE'])],
      gradeOfferings: [{ tenantId: 'runs_g6', academicYearId: YEAR, board: 'CBSE', grade: 'G6' }],
      topics: [topic('g6_fractions', 'G6'), topic('g6_decimals', 'G6')],
    };
    const { db, chapterOfferings } = fakeDb(state);

    expect(await offerChapterToFollowers(db, 'g6_decimals')).toBe(1);
    expect(chapterOfferings).toEqual([{ tenantId: 'runs_g6', topicId: 'g6_decimals' }]);
    expect(state.gradeOfferings.some((o) => o.tenantId === 'dropped_g6')).toBe(false);
  });

  it('counts only CWY’s own topics when deciding a grade is new', async () => {
    const state = {
      tenants: [school('a', ['CBSE'])],
      gradeOfferings: [],
      topics: [
        { ...topic('school_own', 'G7'), visibility: 'TENANT' as const },
        topic('g7_integers', 'G7'),
      ],
    };
    const { db } = fakeDb(state);

    expect(await offerChapterToFollowers(db, 'g7_integers')).toBe(1);
  });
});
