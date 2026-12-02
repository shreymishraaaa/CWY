// TEMPORARY — goes with the Remove button (teacherPaperRemoval.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ papers: vi.fn() }));
vi.mock('@cwy/db', () => ({ prisma: { paper: { findMany: mocks.papers } } }));
vi.mock('@cwy/core', () => ({}));
vi.mock('../middleware/tenant', () => ({ capabilityContext: vi.fn() }));
import {
  papersRemovedByTeacher,
  questionsOfRemovedPapers,
  removedTeacherPaperWhere,
} from './access';

beforeEach(() => vi.resetAllMocks());

describe('papers a teacher removed', () => {
  it('are teacher-set papers that were withdrawn, never CWY’s own', () => {
    expect(removedTeacherPaperWhere.AND[1]).toEqual({ withdrawnAt: { not: null } });
    expect(JSON.stringify(removedTeacherPaperWhere.AND[0])).toContain('TEACHER_UPLOAD');
  });

  it('are looked up only among the papers asked about', async () => {
    mocks.papers.mockResolvedValue([{ id: 'gone' }]);
    expect(await papersRemovedByTeacher(['gone', 'live', 'gone'])).toEqual(new Set(['gone']));
    expect(mocks.papers.mock.calls[0]![0].where.id).toEqual({ in: ['gone', 'live'] });
    expect(await papersRemovedByTeacher([])).toEqual(new Set());
  });

  it('take their cards off the board, but not a question a standing paper still asks', async () => {
    mocks.papers
      // The removed mini test asked q1 and q2; the class paper it came from still asks q2.
      .mockResolvedValueOnce([{ questionIds: ['q1', 'q2'] }])
      .mockResolvedValueOnce([{ questionIds: ['q2', 'q3'] }]);
    expect(await questionsOfRemovedPapers('school')).toEqual(['q1']);
    expect(mocks.papers.mock.calls[0]![0].where).toMatchObject({ ownerTenantId: 'school' });
  });

  it('take nothing when no paper was removed', async () => {
    mocks.papers.mockResolvedValueOnce([]);
    expect(await questionsOfRemovedPapers('school')).toEqual([]);
    expect(mocks.papers).toHaveBeenCalledTimes(1);
  });
});
