import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  classroom: { findMany: vi.fn() },
  paper: { findMany: vi.fn() },
  studentPaper: { findMany: vi.fn() },
}));
vi.mock('@cwy/db', () => ({ prisma: db }));
const { readableTargetsFor } = await import('./staffScope');
const { classPapersReaching } = await import('./roster');

const year = { id: 'y26', label: '2026-27', current: true };
const room = (id: string, grade: string, subjectIds: string[]) => ({
  id,
  name: id,
  board: 'CBSE',
  grade,
  classTeacherMembershipId: null,
  teacherScope: subjectIds.map((subjectId) => ({ subjectId, subject: { name: subjectId } })),
  enrollments: [],
});
const paperFor10A = {
  id: 'ai-paper',
  classroomId: '10a',
  classroom: { academicYearId: 'y26', board: 'CBSE', grade: 'G10' },
  createdBy: 'uploader',
  subjectId: 'ai',
  subject: { name: 'ai' },
};

beforeEach(() => {
  vi.resetAllMocks();
  db.studentPaper.findMany.mockResolvedValue([]);
  db.paper.findMany.mockResolvedValue([paperFor10A]);
});

describe('a paper set for one class reaches every section of its grade', () => {
  it('matches papers set for any class of the same board, grade and year', () => {
    expect(classPapersReaching([{ academicYearId: 'y26', board: 'CBSE', grade: 'G10' }])).toEqual({
      classroom: { OR: [{ academicYearId: 'y26', board: 'CBSE', grade: 'G10' }] },
    });
    expect(classPapersReaching([])).toEqual({ id: { in: [] } });
  });

  it('gives another section its own report when its teacher holds the subject', async () => {
    db.classroom.findMany.mockResolvedValue([room('10b', 'G10', ['ai'])]);
    const targets = await readableTargetsFor(
      { tenantId: 't', membershipId: 'm', userId: 'teacher-10b', wholeTenant: false },
      { year },
    );
    expect(targets).toEqual([{ paperId: 'ai-paper', classroomId: '10b' }]);
  });

  it('does not reach another grade, or a section whose teacher lacks the subject', async () => {
    db.classroom.findMany.mockResolvedValue([
      room('9a', 'G9', ['ai']),
      room('10c', 'G10', ['maths']),
    ]);
    const targets = await readableTargetsFor(
      { tenantId: 't', membershipId: 'm', userId: 'someone', wholeTenant: false },
      { year },
    );
    expect(targets).toEqual([]);
  });

  it('keeps the uploader on their own class report only', async () => {
    db.classroom.findMany.mockResolvedValue([room('10a', 'G10', []), room('10b', 'G10', [])]);
    const targets = await readableTargetsFor(
      { tenantId: 't', membershipId: 'm', userId: 'uploader', wholeTenant: false },
      { year },
    );
    expect(targets).toEqual([{ paperId: 'ai-paper', classroomId: '10a' }]);
  });
});
