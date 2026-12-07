import { beforeEach, expect, it, vi } from 'vitest';

const values = new Map<string, string>();
const warn = vi.fn();
vi.mock('@cwy/config', () => ({ logger: { warn } }));
vi.mock('./redis', () => ({
  getRedis: () => ({
    get: async (key: string) => values.get(key) ?? null,
    multi: () => {
      const ops: (() => void)[] = [];
      const chain = {
        incr: (key: string) => {
          ops.push(() => values.set(key, String(Number(values.get(key) ?? 0) + 1)));
          return chain;
        },
        expire: () => chain,
        set: (key: string, value: string) => {
          ops.push(() => values.set(key, value));
          return chain;
        },
        exec: async () => ops.forEach((op) => op()),
      };
      return chain;
    },
  }),
}));

const { mailFailuresIn, mailHourKey, maskEmailsIn, recordMailFailure } =
  await import('./mailHealth');

beforeEach(() => {
  values.clear();
  warn.mockClear();
});

it('buckets by the UTC hour', () => {
  expect(mailHourKey(new Date('2026-11-18T08:59:59Z'))).toBe('2026-11-18T08');
});

it('masks every address in an error', () => {
  expect(maskEmailsIn('Invalid `to`: priya.sharma@school.in, b@x.co')).toBe(
    'Invalid `to`: p***@school.in, b***@x.co',
  );
});

it('counts failures by hour and keeps the last, masked', async () => {
  const at = new Date('2026-11-18T08:10:00Z');
  await recordMailFailure({ subject: 'Reset', error: 'first', source: 'api' }, at);
  await recordMailFailure(
    { subject: 'Weekly', error: 'refused for nita@school.in', source: 'worker' },
    at,
  );
  const tally = await mailFailuresIn('2026-11-18T08');
  expect(tally.count).toBe(2);
  expect(tally.last).toMatchObject({
    subject: 'Weekly',
    error: 'refused for n***@school.in',
    source: 'worker',
  });
  expect(await mailFailuresIn('2026-11-18T09')).toEqual({ count: 0, last: null });
});
