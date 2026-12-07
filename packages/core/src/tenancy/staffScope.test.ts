import { describe, expect, it, vi } from 'vitest';

vi.mock('@cwy/db', () => ({ prisma: {} }));
const { answerReviewWhere, classroomsOfYear } = await import('./staffScope');

describe('answerReviewWhere', () => {
  it('pairs each readable paper with the students of the class it was read for', () => {
    expect(
      answerReviewWhere(
        'school',
        [
          { id: '10a', studentIds: ['s1', 's2'] },
          { id: '10b', studentIds: ['s3'] },
        ],
        [
          { paperId: 'maths', classroomId: '10a' },
          { paperId: 'maths', classroomId: '10b' },
          { paperId: 'physics', classroomId: '10b' },
        ],
      ),
    ).toEqual({
      tenantId: 'school',
      OR: [
        { paperId: 'maths', studentId: { in: ['s1', 's2'] } },
        { paperId: 'maths', studentId: { in: ['s3'] } },
        { paperId: 'physics', studentId: { in: ['s3'] } },
      ],
    });
  });

  it('reads nothing for a target whose class it does not hold', () => {
    expect(
      answerReviewWhere('school', [], [{ paperId: 'maths', classroomId: 'elsewhere' }]),
    ).toEqual({ tenantId: 'school', OR: [{ paperId: 'maths', studentId: { in: [] } }] });
  });
});

describe('classroomsOfYear', () => {
  it('reads live classes this year, and every class of a past year', () => {
    expect(classroomsOfYear({ id: 'y2', label: '2026-27', current: true })).toEqual({
      academicYearId: 'y2',
      archivedAt: null,
    });
    expect(classroomsOfYear({ id: 'y1', label: '2025-26', current: false })).toEqual({
      academicYearId: 'y1',
    });
  });
});
