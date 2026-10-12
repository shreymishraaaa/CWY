/**
 * Content resolves to the curriculum by concept, so a reader on a cloned year
 * finds what was filed under last year's row — and finds it once. Against an
 * in-memory stand-in for the few queries these helpers make.
 */
import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  conceptKeysOf,
  frequencyByConcept,
  onePerScaffoldLevel,
  questionsUnderWhere,
  resourcePicksOf,
  sameConceptWhere,
  scaffoldLevelsOf,
  subtopicConcepts,
  topicsOfYearByConcept,
} from './content';

const ALGEBRA = 'cbse.10.mathematics.algebra.polynomials.zeroes';
const GEOMETRY = 'cbse.10.mathematics.geometry.triangles.similarity';

// Two years of the same sub-topics: same conceptKey, different rows.
const subtopics = [
  { id: 'st_2026_alg', conceptKey: ALGEBRA, yearId: 'y26' },
  { id: 'st_2027_alg', conceptKey: ALGEBRA, yearId: 'y27' },
  { id: 'st_2026_geo', conceptKey: GEOMETRY, yearId: 'y26' },
  { id: 'st_2027_geo', conceptKey: GEOMETRY, yearId: 'y27' },
];
const topics = [
  {
    id: 't26_alg',
    name: 'Polynomials',
    subjectId: 's26',
    conceptKey: 'cbse.10.m.a.p',
    yearId: 'y26',
  },
  {
    id: 't27_alg',
    name: 'Polynomials',
    subjectId: 's27',
    conceptKey: 'cbse.10.m.a.p',
    yearId: 'y27',
  },
];
// The bank is filed under 2026-27 only, as the seed writes it.
const questions = [
  { id: 'q1', conceptKey: ALGEBRA, board: 'CBSE', frequencyCount: 3 },
  { id: 'q2', conceptKey: ALGEBRA, board: 'CBSE', frequencyCount: 2 },
  { id: 'q3', conceptKey: GEOMETRY, board: 'CBSE', frequencyCount: 5 },
  { id: 'q4', conceptKey: GEOMETRY, board: 'ICSE', frequencyCount: 7 },
];
const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const scaffold = [
  {
    id: 'l0_26',
    subtopicId: 'st_2026_alg',
    level: 0,
    board: 'CBSE',
    grade: 'TEN',
    updatedAt: day(1),
  },
  {
    id: 'l1_26',
    subtopicId: 'st_2026_alg',
    level: 1,
    board: 'CBSE',
    grade: 'TEN',
    updatedAt: day(5),
  },
  {
    id: 'l1_27',
    subtopicId: 'st_2027_alg',
    level: 1,
    board: 'CBSE',
    grade: 'TEN',
    updatedAt: day(2),
  },
  {
    id: 'l0_icse',
    subtopicId: 'st_2026_alg',
    level: 0,
    board: 'ICSE',
    grade: 'TEN',
    updatedAt: day(1),
  },
];
const picks = [
  {
    tenantId: 'school',
    subtopicId: 'st_2026_alg',
    kind: 'VIDEO',
    url: 'https://a',
    createdAt: day(1),
  },
  {
    tenantId: 'school',
    subtopicId: 'st_2027_alg',
    kind: 'VIDEO',
    url: 'https://a',
    createdAt: day(3),
  },
  {
    tenantId: 'school',
    subtopicId: 'st_2027_alg',
    kind: 'PRACTICE',
    url: '/practice',
    createdAt: day(2),
  },
  {
    tenantId: 'other',
    subtopicId: 'st_2026_alg',
    kind: 'VIDEO',
    url: 'https://leak',
    createdAt: day(1),
  },
];

type Where = Record<string, unknown>;
const inList = (where: Where | undefined, field: string) =>
  ((where?.[field] as { in?: string[] } | undefined)?.in ?? null) as string[] | null;
const conceptOfSubtopic = (id: string) => subtopics.find((s) => s.id === id)?.conceptKey;

const db = {
  subTopic: {
    findMany: async ({ where }: { where: Where }) => {
      const ids = inList(where, 'id')!;
      return subtopics
        .filter((s) => ids.includes(s.id))
        .map(({ id, conceptKey }) => ({ id, conceptKey }));
    },
    findUnique: async ({ where }: { where: { id: string } }) => {
      const row = subtopics.find((s) => s.id === where.id);
      return row ? { conceptKey: row.conceptKey } : null;
    },
  },
  question: {
    groupBy: async ({ where }: { where: { AND: [Where, Where] } }) => {
      const [extra, keys] = where.AND;
      const wanted = inList(keys, 'conceptKey')!;
      const sums = new Map<string, number>();
      for (const q of questions) {
        if (!wanted.includes(q.conceptKey)) continue;
        if (extra.board && extra.board !== q.board) continue;
        sums.set(q.conceptKey, (sums.get(q.conceptKey) ?? 0) + q.frequencyCount);
      }
      return [...sums].map(([conceptKey, sum]) => ({ conceptKey, _sum: { frequencyCount: sum } }));
    },
  },
  scaffoldLevel: {
    findMany: async ({ where }: { where: { subtopic: { conceptKey: string }; board?: string } }) =>
      scaffold.filter(
        (l) =>
          conceptOfSubtopic(l.subtopicId) === where.subtopic.conceptKey &&
          (!where.board || l.board === where.board),
      ),
  },
  teacherResourcePick: {
    findMany: async ({
      where,
    }: {
      where: { tenantId: string; kind?: string; subtopic: { conceptKey: { in: string[] } } };
    }) =>
      picks
        .filter(
          (p) =>
            p.tenantId === where.tenantId &&
            (!where.kind || p.kind === where.kind) &&
            where.subtopic.conceptKey.in.includes(conceptOfSubtopic(p.subtopicId)!),
        )
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((p) => ({
          kind: p.kind,
          url: p.url,
          subtopic: { conceptKey: conceptOfSubtopic(p.subtopicId)! },
        })),
  },
  topic: {
    findMany: async ({
      where,
    }: {
      where: { conceptKey: { in: string[] }; subject: { academicYearId: string } };
    }) =>
      topics
        .filter(
          (t) =>
            where.conceptKey.in.includes(t.conceptKey) && t.yearId === where.subject.academicYearId,
        )
        .map(({ id, name, subjectId, conceptKey }) => ({ id, name, subjectId, conceptKey })),
  },
} as unknown as PrismaClient;

describe('conceptKeysOf / where fragments', () => {
  it('deduplicates concepts, so two years of one sub-topic is one key', () => {
    expect(conceptKeysOf(subtopics)).toEqual([ALGEBRA, GEOMETRY]);
  });

  it('filters questions on their own conceptKey column, not the tree join', () => {
    expect(questionsUnderWhere([subtopics[1]!])).toEqual({ conceptKey: { in: [ALGEBRA] } });
    expect(sameConceptWhere(subtopics)).toEqual({ conceptKey: { in: [ALGEBRA, GEOMETRY] } });
  });

  it('an empty reader matches nothing rather than everything', () => {
    expect(questionsUnderWhere([])).toEqual({ conceptKey: { in: [] } });
  });
});

describe('subtopicConcepts', () => {
  it('resolves any year’s id, drops unknown ones, and makes no query for none', async () => {
    expect(await subtopicConcepts(db, ['st_2027_geo', 'nope'])).toEqual([
      { id: 'st_2027_geo', conceptKey: GEOMETRY },
    ]);
    expect(await subtopicConcepts({} as PrismaClient, [])).toEqual([]);
  });
});

describe('frequencyByConcept', () => {
  it('a reader on the cloned year sees the weightage filed under the old one', async () => {
    const thisYear = subtopics.filter((s) => s.yearId === 'y27');
    const sums = await frequencyByConcept(db, thisYear, { board: 'CBSE' });
    expect(sums.get(ALGEBRA)).toBe(5);
    // The caller's own filters still apply (the ICSE question is not counted).
    expect(sums.get(GEOMETRY)).toBe(5);
  });

  it('is the same for a reader still on the old year', async () => {
    const lastYear = subtopics.filter((s) => s.yearId === 'y26');
    const sums = await frequencyByConcept(db, lastYear, { board: 'CBSE' });
    expect([...sums]).toEqual([
      [ALGEBRA, 5],
      [GEOMETRY, 5],
    ]);
  });
});

describe('onePerScaffoldLevel / scaffoldLevelsOf', () => {
  it('keeps one row per level, preferring the sub-topic asked for', () => {
    const rows = onePerScaffoldLevel(
      scaffold.filter((l) => l.board === 'CBSE'),
      'st_2027_alg',
    );
    expect(rows.map((r) => r.id)).toEqual(['l0_26', 'l1_27']);
  });

  it('without a preference, the most recently edited wins', () => {
    const rows = onePerScaffoldLevel(scaffold.filter((l) => l.board === 'CBSE'));
    expect(rows.map((r) => r.id)).toEqual(['l0_26', 'l1_26']);
  });

  it('reaches last year’s levels from this year’s sub-topic id, in the cohort only', async () => {
    const rows = await scaffoldLevelsOf(db, 'st_2027_alg', { board: 'CBSE', grade: 'TEN' });
    expect(rows.map((r) => r.id)).toEqual(['l0_26', 'l1_27']);
    expect(await scaffoldLevelsOf(db, 'unknown')).toEqual([]);
  });
});

describe('resourcePicksOf', () => {
  it('lists a school’s picks across years once each, keyed by the id asked for', async () => {
    const out = await resourcePicksOf(db, 'school', ['st_2027_alg']);
    expect(out.get('st_2027_alg')).toEqual([
      { kind: 'VIDEO', url: 'https://a' },
      { kind: 'PRACTICE', url: '/practice' },
    ]);
  });

  it('never reads another workspace’s picks, and narrows by kind', async () => {
    const out = await resourcePicksOf(db, 'school', ['st_2026_alg'], 'VIDEO');
    expect(out.get('st_2026_alg')).toEqual([{ kind: 'VIDEO', url: 'https://a' }]);
  });
});

describe('topicsOfYearByConcept', () => {
  it('maps a concept to that year’s topic row', async () => {
    const map = await topicsOfYearByConcept(db, 'y27', ['cbse.10.m.a.p', 'gone']);
    expect(map.get('cbse.10.m.a.p')).toEqual({
      id: 't27_alg',
      name: 'Polynomials',
      subjectId: 's27',
    });
    expect(map.has('gone')).toBe(false);
  });
});
