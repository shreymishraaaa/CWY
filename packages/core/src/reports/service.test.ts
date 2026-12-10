import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({
  paper: { findMany: vi.fn() },
  classroom: { findMany: vi.fn() },
  tenantMembership: { findFirst: vi.fn(), findMany: vi.fn() },
  studentPaper: { findMany: vi.fn() },
  question: { findMany: vi.fn() },
  questionResult: { findMany: vi.fn() },
  attempt: { groupBy: vi.fn(), findMany: vi.fn() },
}));
vi.mock('@cwy/db', () => ({ prisma: db, resourcePicksOf: vi.fn() }));
vi.mock('../students', () => ({
  resolveStudentNames: async () => new Map([['student', 'Aarav Sharma']]),
}));
import { loadPaperSittings } from './service';
const start = new Date('2025-04-01');
const end = new Date('2026-04-01');
const room = (archived: boolean) => ({
  id: archived ? 'old' : 'current',
  name: 'Grade 10 A',
  section: 'A',
  grade: 'TEN',
  archivedAt: archived ? end : null,
  teacherScope: [],
  enrollments: [
    {
      enrolledAt: archived ? start : end,
      leftAt: archived ? end : null,
      membership: { userId: 'student' },
    },
  ],
});
beforeEach(() => {
  vi.resetAllMocks();
  db.paper.findMany.mockResolvedValue([
    {
      id: 'paper',
      title: 'Mathematics',
      board: 'CBSE',
      grade: 'TEN',
      mode: 'MOCK',
      createdAt: start,
      totalMarks: 0,
      questionIds: [],
      subjectId: 'math',
      subject: { name: 'Maths' },
    },
  ]);
  db.classroom.findMany.mockResolvedValue([room(true), room(false)]);
  db.tenantMembership.findFirst.mockResolvedValue(null);
  db.tenantMembership.findMany.mockImplementation(async (args: { where?: { role?: string } }) =>
    args?.where?.role === 'TEACHER'
      ? []
      : [{ userId: 'student', studentProfile: { rollNumber: '01' } }],
  );
  db.studentPaper.findMany.mockResolvedValue([
    {
      id: 'new-attempt',
      studentId: 'student',
      paperId: 'paper',
      status: 'submitted',
      startedAt: new Date('2026-05-01'),
    },
    {
      id: 'old-attempt',
      studentId: 'student',
      paperId: 'paper',
      status: 'submitted',
      startedAt: new Date('2026-03-01'),
    },
    {
      id: 'before-enrollment',
      studentId: 'student',
      paperId: 'paper',
      status: 'submitted',
      startedAt: new Date('2025-03-01'),
    },
  ]);
  db.question.findMany.mockResolvedValue([]);
  db.questionResult.findMany.mockResolvedValue([]);
  db.attempt.groupBy.mockResolvedValue([]);
  db.attempt.findMany.mockResolvedValue([]);
});
describe('historical class reports', () => {
  it('loads closed enrolments even if the membership is no longer active', async () => {
    await loadPaperSittings('school', [{ paperId: 'paper', classroomId: 'old' }]);
    expect(db.classroom.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['old'] }, tenantId: 'school' },
        select: expect.objectContaining({
          enrollments: expect.objectContaining({
            where: {
              tenantId: 'school',
              membership: { tenantId: 'school', role: 'STUDENT' },
              OR: [
                { classroom: { archivedAt: { not: null } } },
                { leftAt: null, membership: { status: 'ACTIVE' } },
              ],
            },
          }),
        }),
      }),
    );
  });
  it('retains the old sitting after the same student retakes the paper next year', async () => {
    const reports = await loadPaperSittings('school', [
      { paperId: 'paper', classroomId: 'old' },
      { paperId: 'paper', classroomId: 'current' },
    ]);
    expect(reports.get('paper:old')?.roster).toHaveLength(1);
    expect(reports.get('paper:old')?.sittings.get('student')?.studentPaperId).toBe('old-attempt');
    expect(reports.get('paper:current')?.sittings.get('student')?.studentPaperId).toBe(
      'new-attempt',
    );
    expect(db.questionResult.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { studentPaperId: { in: ['old-attempt', 'new-attempt'] } },
      }),
    );
  });
  it('keeps pending reviews in their own sitting and gives final grades precedence', async () => {
    db.attempt.findMany.mockResolvedValue([
      { studentPaperId: 'old-attempt', questionId: 'old-review' },
      { studentPaperId: 'new-attempt', questionId: 'new-review' },
      { studentPaperId: 'new-attempt', questionId: 'just-graded' },
    ]);
    db.questionResult.findMany.mockResolvedValue([
      {
        studentPaperId: 'new-attempt',
        questionId: 'just-graded',
        finalBin: 'GREEN',
        earnedMarks: 2,
        overTime: false,
      },
    ]);
    const reports = await loadPaperSittings('school', [
      { paperId: 'paper', classroomId: 'old' },
      { paperId: 'paper', classroomId: 'current' },
    ]);
    expect(reports.get('paper:old')?.sittings.get('student')?.pendingQuestionIds).toEqual(
      new Set(['old-review']),
    );
    expect(reports.get('paper:current')?.sittings.get('student')?.pendingQuestionIds).toEqual(
      new Set(['new-review']),
    );
  });
  it('does not borrow an attempt from before the historical enrolment', async () => {
    db.studentPaper.findMany.mockResolvedValue([
      {
        id: 'too-early',
        studentId: 'student',
        paperId: 'paper',
        status: 'submitted',
        startedAt: new Date('2025-03-01'),
      },
    ]);
    const reports = await loadPaperSittings('school', [{ paperId: 'paper', classroomId: 'old' }]);
    expect(reports.get('paper:old')?.sittings.size).toBe(0);
  });
  it('does not treat a missing or foreign classroom as a workspace-wide report', async () => {
    db.classroom.findMany.mockResolvedValue([]);
    const reports = await loadPaperSittings('school', [
      { paperId: 'paper', classroomId: 'foreign' },
    ]);
    expect(reports.size).toBe(0);
  });
  it('keeps the latest sitting for workspace-wide reports', async () => {
    const reports = await loadPaperSittings('school', [{ paperId: 'paper', classroomId: null }]);
    expect(reports.get('paper:')?.sittings.get('student')?.studentPaperId).toBe('new-attempt');
  });
});

describe('subject teacher on the report header', () => {
  const assigned = {
    ...room(false),
    teacherScope: [
      { subjectId: 'math', subject: { name: 'Maths' }, membership: { user: { name: 'Viewer' } } },
    ],
  };
  const withPaperBy = (createdBy: string) => {
    db.paper.findMany.mockResolvedValue([
      {
        id: 'paper',
        title: 'Mathematics',
        board: 'CBSE',
        grade: 'TEN',
        mode: 'MOCK',
        createdAt: start,
        totalMarks: 0,
        questionIds: [],
        subjectId: 'math',
        subject: { name: 'Maths' },
        createdBy,
      },
    ]);
    db.classroom.findMany.mockResolvedValue([assigned]);
  };

  it('names the teacher who uploaded the paper, not other assigned staff', async () => {
    withPaperBy('uploader');
    db.tenantMembership.findMany.mockImplementation(async (args: { where?: { role?: string } }) =>
      args?.where?.role === 'TEACHER'
        ? [{ userId: 'uploader', user: { name: 'Surendra Pratap' } }]
        : [{ userId: 'student', studentProfile: { rollNumber: '01' } }],
    );
    const reports = await loadPaperSittings('school', [
      { paperId: 'paper', classroomId: 'current' },
    ]);
    expect(reports.get('paper:current')?.header.subjectTeacher).toBe('Surendra Pratap');
  });

  it('falls back to the assigned subject teachers when no teacher uploaded it', async () => {
    withPaperBy('platform-admin');
    const reports = await loadPaperSittings('school', [
      { paperId: 'paper', classroomId: 'current' },
    ]);
    expect(reports.get('paper:current')?.header.subjectTeacher).toBe('Viewer');
  });
});
