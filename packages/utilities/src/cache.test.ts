import { beforeEach, expect, it, vi } from 'vitest';

const values = new Map<string, string>();
vi.mock('@cwy/config', () => ({ logger: { warn: vi.fn() } }));
vi.mock('./redis', () => ({
  getRedis: () => ({
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => values.set(key, value),
    multi: () => {
      const keys: string[] = [];
      const chain = {
        incr: (key: string) => {
          keys.push(key);
          return chain;
        },
        expire: () => chain,
        exec: async () => {
          for (const key of keys) values.set(key, String(Number(values.get(key) ?? 0) + 1));
          return [[null, 1]];
        },
      };
      return chain;
    },
  }),
}));
import { getOrSetReport, getOrSetTeacherOverview, invalidateAssessmentReports } from './cache';

beforeEach(() => values.clear());
const scope = {
  tenantId: 'school',
  studentId: 'student',
  studentPaperId: 'sitting',
  paperId: 'paper',
  board: 'CBSE',
  grade: 'TEN',
};

it('refreshes cached sitting, student and teacher reports after a teacher grade', async () => {
  await getOrSetReport('sitting', 'marks-breakdown', async () => 'before');
  await getOrSetReport('school:student:CBSE:TEN', 'progress-dashboard', async () => 'before');
  await getOrSetTeacherOverview('school', 'paper', async () => 'before');
  await getOrSetTeacherOverview('another-school', 'paper', async () => 'other school');
  await invalidateAssessmentReports(scope);
  expect(await getOrSetReport('sitting', 'marks-breakdown', async () => 'after')).toBe('after');
  expect(
    await getOrSetReport('school:student:CBSE:TEN', 'progress-dashboard', async () => 'after'),
  ).toBe('after');
  expect(await getOrSetTeacherOverview('school', 'paper', async () => 'after')).toBe('after');
  expect(await getOrSetTeacherOverview('another-school', 'paper', async () => 'wrong')).toBe(
    'other school',
  );
});

it('does not serve an old computation that finishes after invalidation', async () => {
  let started!: () => void;
  const began = new Promise<void>((resolve) => {
    started = resolve;
  });
  let finish!: (value: string) => void;
  const old = getOrSetReport('sitting', 'marks-breakdown', () => {
    started();
    return new Promise<string>((resolve) => {
      finish = resolve;
    });
  });
  await began;
  await invalidateAssessmentReports(scope);
  finish('stale');
  await old;
  expect(await getOrSetReport('sitting', 'marks-breakdown', async () => 'new grade')).toBe(
    'new grade',
  );
});
