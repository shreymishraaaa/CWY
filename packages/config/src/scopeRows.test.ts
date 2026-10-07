import { describe, expect, it } from 'vitest';
import {
  expandAssignments,
  mergeTeacherScope,
  normalizeScopeRows,
  type ScopeRow,
} from './scopeRows';

const row = (over: Partial<ScopeRow> = {}): ScopeRow => ({
  classroomId: '10a',
  membershipId: 'priya',
  subjectId: 'maths',
  unitId: null,
  ...over,
});

describe('normalizeScopeRows', () => {
  it('lets the whole subject absorb its unit rows', () => {
    expect(
      normalizeScopeRows([row({ unitId: 'algebra' }), row(), row({ unitId: 'geometry' })]),
    ).toEqual([row()]);
  });

  it('deduplicates whole-subject rows the unique index cannot', () => {
    expect(normalizeScopeRows([row(), row()])).toEqual([row()]);
  });

  it('deduplicates unit rows and keeps distinct units', () => {
    expect(
      normalizeScopeRows([
        row({ unitId: 'algebra' }),
        row({ unitId: 'algebra' }),
        row({ unitId: 'geometry' }),
      ]),
    ).toEqual([row({ unitId: 'algebra' }), row({ unitId: 'geometry' })]);
  });

  it('absorbs only within the same class, teacher and subject', () => {
    const rows = [
      row(),
      row({ classroomId: '10b', unitId: 'algebra' }),
      row({ membershipId: 'rahul', unitId: 'algebra' }),
      row({ subjectId: 'science', unitId: 'optics' }),
    ];
    expect(normalizeScopeRows(rows)).toEqual(rows);
  });
});

describe('expandAssignments', () => {
  it('turns "all units" into one null-unit row', () => {
    expect(
      expandAssignments('priya', [{ classroomId: '10a', subjectId: 'maths', unitIds: null }]),
    ).toEqual([row()]);
  });

  it('turns a unit selection into one row per unit', () => {
    expect(
      expandAssignments('priya', [
        { classroomId: '10a', subjectId: 'maths', unitIds: ['algebra', 'geometry'] },
      ]),
    ).toEqual([row({ unitId: 'algebra' }), row({ unitId: 'geometry' })]);
  });
});

describe('mergeTeacherScope', () => {
  const held = [row({ unitId: 'algebra' }), row({ classroomId: '10b', subjectId: 'science' })];

  it('merge adds to what is held, and whole-subject absorbs a held unit', () => {
    expect(mergeTeacherScope(held, [row()], 'merge')).toEqual([
      row({ classroomId: '10b', subjectId: 'science' }),
      row(),
    ]);
  });

  it('merge does not duplicate a row already held', () => {
    expect(mergeTeacherScope(held, [row({ unitId: 'algebra' })], 'merge')).toEqual(held);
  });

  it('replace is exactly the incoming set, normalized', () => {
    expect(mergeTeacherScope(held, [row({ unitId: 'geometry' }), row()], 'replace')).toEqual([
      row(),
    ]);
    expect(mergeTeacherScope(held, [], 'replace')).toEqual([]);
  });
});
