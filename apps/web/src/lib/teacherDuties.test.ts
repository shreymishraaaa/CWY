import { describe, expect, it } from 'vitest';
import type { StaffAssignmentDTO } from '@cwy/config/contracts';
import { cohortsOf, dutiesOf, dutiesPayload, NO_DUTIES, subjectSummary } from './teacherDuties';

const room = (id: string, grade: string, section: string | null) => ({
  id,
  board: 'CBSE',
  grade,
  section,
  name: `CBSE Grade ${grade === 'TEN' ? '10' : '9'}${section ? ` ${section}` : ''}`,
});
const rooms = [room('10a', 'TEN', 'A'), room('10b', 'TEN', 'B'), room('9a', 'G9', 'A')];

const row = (
  classroomId: string,
  subjectId: string,
  unitId: string | null = null,
): StaffAssignmentDTO => ({
  classroomId,
  classroomName: rooms.find((r) => r.id === classroomId)!.name,
  subjectId,
  subjectName: subjectId === 'maths' ? 'Mathematics' : 'Science',
  unitId,
  unitName: unitId,
});

describe('dutiesOf', () => {
  it('folds the same subject in two sections of a class into one line', () => {
    const duties = dutiesOf(
      { assignments: [row('10a', 'maths'), row('10b', 'maths')], classTeacherOf: [] },
      rooms,
    );
    expect(duties.subjectTeacher).toBe(true);
    expect(duties.classTeacher).toBe(false);
    expect(duties.lines).toEqual([
      { cohort: 'CBSE:TEN', classroomIds: ['10a', '10b'], subjectId: 'maths', unitIds: null },
    ]);
  });

  it('keeps sections apart when they hold different units, and classes apart always', () => {
    const duties = dutiesOf(
      {
        assignments: [
          row('10a', 'maths', 'algebra'),
          row('10a', 'maths', 'geometry'),
          row('10b', 'maths'),
          row('9a', 'maths'),
        ],
        classTeacherOf: [],
      },
      rooms,
    );
    expect(duties.lines).toEqual([
      {
        cohort: 'CBSE:TEN',
        classroomIds: ['10a'],
        subjectId: 'maths',
        unitIds: ['algebra', 'geometry'],
      },
      { cohort: 'CBSE:TEN', classroomIds: ['10b'], subjectId: 'maths', unitIds: null },
      { cohort: 'CBSE:G9', classroomIds: ['9a'], subjectId: 'maths', unitIds: null },
    ]);
  });

  it('reads a class teacher with no subjects as class teacher only', () => {
    const duties = dutiesOf(
      { assignments: [], classTeacherOf: [{ id: '10b', name: 'CBSE Grade 10 B' }] },
      rooms,
    );
    expect(duties).toEqual({
      subjectTeacher: false,
      lines: [],
      classTeacher: true,
      classTeacherCohort: 'CBSE:TEN',
      classTeacherOf: '10b',
    });
  });

  it('does not merge two classes the page does not list', () => {
    const duties = dutiesOf(
      {
        assignments: [
          { ...row('10a', 'maths'), classroomId: 'gone-1' },
          { ...row('10a', 'maths'), classroomId: 'gone-2' },
        ],
        classTeacherOf: [],
      },
      rooms,
    );
    expect(duties.lines.map((line) => line.classroomIds)).toEqual([['gone-1'], ['gone-2']]);
  });
});

describe('dutiesPayload', () => {
  it('sends a row per section, and the class teacher', () => {
    expect(
      dutiesPayload({
        subjectTeacher: true,
        lines: [
          { cohort: 'CBSE:TEN', classroomIds: ['10a', '10b'], subjectId: 'maths', unitIds: null },
        ],
        classTeacher: true,
        classTeacherCohort: 'CBSE:G9',
        classTeacherOf: '9a',
      }),
    ).toEqual({
      assignments: [
        { classroomId: '10a', subjectId: 'maths', unitIds: null },
        { classroomId: '10b', subjectId: 'maths', unitIds: null },
      ],
      classTeacherOf: '9a',
    });
  });

  it('sends an unticked duty empty, which is what takes it away', () => {
    const held = dutiesOf(
      {
        assignments: [row('10a', 'maths')],
        classTeacherOf: [{ id: '10b', name: 'CBSE Grade 10 B' }],
      },
      rooms,
    );
    expect(dutiesPayload({ ...held, subjectTeacher: false })).toEqual({
      assignments: [],
      classTeacherOf: '10b',
    });
    expect(dutiesPayload({ ...held, classTeacher: false })).toEqual({
      assignments: [{ classroomId: '10a', subjectId: 'maths', unitIds: null }],
      classTeacherOf: null,
    });
    expect(dutiesPayload(NO_DUTIES)).toEqual({ assignments: [], classTeacherOf: null });
  });

  it('round-trips what the server stored', () => {
    const stored = [row('10a', 'maths'), row('10b', 'maths'), row('9a', 'science', 'cells')];
    const payload = dutiesPayload(dutiesOf({ assignments: stored, classTeacherOf: [] }, rooms));
    expect(payload.assignments).toEqual([
      { classroomId: '10a', subjectId: 'maths', unitIds: null },
      { classroomId: '10b', subjectId: 'maths', unitIds: null },
      { classroomId: '9a', subjectId: 'science', unitIds: ['cells'] },
    ]);
  });
});

describe('labels', () => {
  it('lists each class once, by board and grade', () => {
    expect(cohortsOf(rooms as never)).toEqual([
      { key: 'CBSE:TEN', label: 'CBSE · Class 10' },
      { key: 'CBSE:G9', label: 'CBSE · Class 9' },
    ]);
  });

  it('summarises what a subject teacher takes, and where only some units', () => {
    expect(
      subjectSummary([row('10a', 'maths'), row('10b', 'maths'), row('9a', 'science', 'cells')]),
    ).toBe(
      'Mathematics — CBSE Grade 10 A, CBSE Grade 10 B · Science — CBSE Grade 9 A (some units)',
    );
  });
});
