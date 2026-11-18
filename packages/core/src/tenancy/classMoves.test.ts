import { describe, expect, it, vi } from 'vitest';

vi.mock('@cwy/db', () => ({ prisma: {} }));

import { CLASS_MOVE_GRACE_SECONDS } from '@cwy/config/contracts';
import { SITTING_GRACE_MS, classMoveDueAt, sittingIsLive } from './classMoves';

const at = (iso: string) => new Date(iso);
const sitting = (over: Partial<Parameters<typeof sittingIsLive>[0]> = {}) => ({
  status: 'in_progress',
  startedAt: at('2026-11-18T10:00:00Z'),
  submittedAt: null,
  paper: { totalSeconds: 3600 },
  ...over,
});

describe('a test still being sat', () => {
  it('is open and inside its paper’s time plus a grace', () => {
    expect(sittingIsLive(sitting(), at('2026-11-18T10:30:00Z'))).toBe(true);
    // An hour's paper, fifteen minutes' grace: live until 11:15.
    expect(sittingIsLive(sitting(), at('2026-11-18T11:14:00Z'))).toBe(true);
    expect(sittingIsLive(sitting(), at('2026-11-18T11:16:00Z'))).toBe(false);
    expect(SITTING_GRACE_MS).toBe(15 * 60_000);
  });

  it('is not live once submitted', () => {
    expect(sittingIsLive(sitting({ status: 'submitted' }), at('2026-11-18T10:05:00Z'))).toBe(false);
  });
});

describe('when a held move takes effect', () => {
  it('waits while the test is still being sat', () => {
    expect(
      classMoveDueAt({ effectiveAt: null, studentPaper: sitting() }, at('2026-11-18T10:30:00Z')),
    ).toBeNull();
  });

  it('is the countdown’s deadline once the test is submitted', () => {
    const effectiveAt = at('2026-11-18T10:42:00Z');
    expect(
      classMoveDueAt(
        {
          effectiveAt,
          studentPaper: sitting({ status: 'submitted', submittedAt: at('2026-11-18T10:40:00Z') }),
        },
        at('2026-11-18T10:41:00Z'),
      ),
    ).toEqual(effectiveAt);
  });

  it('is two minutes after a submission the countdown missed', () => {
    const due = classMoveDueAt(
      {
        effectiveAt: null,
        studentPaper: sitting({ status: 'submitted', submittedAt: at('2026-11-18T10:40:00Z') }),
      },
      at('2026-11-18T10:41:00Z'),
    );
    expect(due?.getTime()).toBe(
      at('2026-11-18T10:40:00Z').getTime() + CLASS_MOVE_GRACE_SECONDS * 1000,
    );
    expect(CLASS_MOVE_GRACE_SECONDS).toBe(120);
  });

  it('is now for a test that was abandoned', () => {
    const now = at('2026-11-18T12:00:00Z');
    expect(classMoveDueAt({ effectiveAt: null, studentPaper: sitting() }, now)).toEqual(now);
  });
});
