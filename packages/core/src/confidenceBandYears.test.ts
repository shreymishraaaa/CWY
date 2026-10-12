/**
 * Confidence bands across an academic-year rollover. A band's `topicId` is
 * whichever year's topic it was computed under, so the write files it under
 * the workspace's own year and the read matches by concept — a school that
 * rolled over keeps its bands, and a workspace that did not sees no change.
 * Against an in-memory stand-in for the tables involved.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const CONCEPT = 'cbse.10.mathematics.algebra.polynomials';
const topics = [
  { id: 't26', conceptKey: CONCEPT, yearId: 'y26' },
  { id: 't27', conceptKey: CONCEPT, yearId: 'y27' },
];

interface BandRow {
  tenantId: string;
  studentId: string;
  topicId: string;
  board: string;
  grade: string;
  band: string | null;
  papersCount: number;
  computedAt: Date;
}
const state = {
  bands: [] as BandRow[],
  tenantYear: 'y26',
  // Every result is on a question filed under LAST year's topic, as the bank is.
  results: ['p1', 'p2', 'p3'].map((studentPaperId) => ({
    studentPaperId,
    finalBin: 'GREEN',
    question: { subtopic: { topic: { id: 't26', conceptKey: CONCEPT } } },
  })),
};

vi.mock('@cwy/db', () => ({
  prisma: {
    questionResult: { findMany: async () => state.results },
    topic: {
      findMany: async ({ where }: { where: Record<string, any> }) =>
        topics
          .filter((t) =>
            where.id
              ? where.id.in.includes(t.id)
              : where.conceptKey.in.includes(t.conceptKey) &&
                t.yearId === where.subject.academicYearId,
          )
          .map((t) => ({
            id: t.id,
            name: 'Polynomials',
            subjectId: 's',
            conceptKey: t.conceptKey,
          })),
    },
    confidenceBand: {
      findMany: async ({ where }: { where: Partial<BandRow> }) =>
        state.bands.filter((b) => b.tenantId === where.tenantId && b.studentId === where.studentId),
      upsert: async ({ create }: { create: BandRow }) => {
        const i = state.bands.findIndex(
          (b) => b.tenantId === create.tenantId && b.topicId === create.topicId,
        );
        if (i >= 0) state.bands[i] = create;
        else state.bands.push(create);
      },
    },
  },
  academicYearOfTenant: async () => ({ id: state.tenantYear, label: '', slug: '' }),
  topicsOfYearByConcept: async (_db: unknown, yearId: string, keys: Iterable<string>) => {
    const wanted = [...keys];
    return new Map(
      topics
        .filter((t) => t.yearId === yearId && wanted.includes(t.conceptKey))
        .map((t) => [t.conceptKey, { id: t.id, name: 'Polynomials', subjectId: 's' }]),
    );
  },
}));

const { confidenceBandsFor, recomputeConfidenceBands } = await import('./confidenceBand');
const scope = { tenantId: 'school', studentId: 'stu', board: 'CBSE', grade: 'TEN' };

beforeEach(() => {
  state.bands = [];
  state.tenantYear = 'y26';
});

describe('confidence bands across years', () => {
  it('a workspace on the original year is unchanged: stored and read under its own topic', async () => {
    await recomputeConfidenceBands('school', 'stu', 'CBSE', 'TEN');
    expect(state.bands.map((b) => b.topicId)).toEqual(['t26']);
    const read = await confidenceBandsFor(scope, [{ id: 't26', conceptKey: CONCEPT }]);
    expect(read.get('t26')?.band).toBe('GREEN');
  });

  it('a band stored before the rollover answers for this year’s topic', async () => {
    await recomputeConfidenceBands('school', 'stu', 'CBSE', 'TEN');
    state.tenantYear = 'y27';
    const read = await confidenceBandsFor(scope, [{ id: 't27', conceptKey: CONCEPT }]);
    expect(read.get('t27')?.band).toBe('GREEN');
  });

  it('after the rollover, recompute files the band under this year’s topic, and the newer wins', async () => {
    await recomputeConfidenceBands('school', 'stu', 'CBSE', 'TEN');
    state.bands[0]!.computedAt = new Date(0);
    state.bands[0]!.band = 'BLUE';
    state.tenantYear = 'y27';
    await recomputeConfidenceBands('school', 'stu', 'CBSE', 'TEN');
    expect(state.bands.map((b) => b.topicId).sort()).toEqual(['t26', 't27']);
    const read = await confidenceBandsFor(scope, [{ id: 't27', conceptKey: CONCEPT }]);
    expect(read.size).toBe(1);
    expect(read.get('t27')?.band).toBe('GREEN');
  });

  it('never reads another workspace’s band', async () => {
    await recomputeConfidenceBands('other', 'stu', 'CBSE', 'TEN');
    const read = await confidenceBandsFor(scope, [{ id: 't26', conceptKey: CONCEPT }]);
    expect(read.size).toBe(0);
  });
});
