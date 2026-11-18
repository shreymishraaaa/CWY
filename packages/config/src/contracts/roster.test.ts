import { describe, expect, it } from 'vitest';
import { moveStudentsBody, pastRecordsQuery, updateStudentBody } from './tenancy';

describe('what a school may change about a student', () => {
  it('takes a roll number and a parent’s email', () => {
    expect(
      updateStudentBody.parse({ rollNumber: ' 14 ', parentEmail: 'parent@example.test' }),
    ).toEqual({ rollNumber: '14', parentEmail: 'parent@example.test' });
    expect(updateStudentBody.parse({ rollNumber: null })).toEqual({ rollNumber: null });
  });

  it('refuses the name and admission number, which are fixed once entered', () => {
    for (const fixed of [{ name: 'Someone Else' }, { admissionNumber: 'X999' }]) {
      const parsed = updateStudentBody.safeParse(fixed);
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]?.code).toBe('unrecognized_keys');
    }
  });

  it('refuses class, section, board and grade — those move with the class', () => {
    for (const moved of [{ section: 'B' }, { board: 'CBSE' }, { grade: 'G9' }]) {
      expect(updateStudentBody.safeParse(moved).success).toBe(false);
    }
  });
});

describe('moving students to another class', () => {
  it('takes one student or a whole class, and the class to go to', () => {
    expect(moveStudentsBody.safeParse({ membershipIds: ['m1'], classroomId: 'c1' }).success).toBe(
      true,
    );
    const whole = Array.from({ length: 200 }, (_, i) => `m${i}`);
    expect(moveStudentsBody.safeParse({ membershipIds: whole, classroomId: 'c1' }).success).toBe(
      true,
    );
  });

  it('needs at least one student, at most two hundred, and a class', () => {
    expect(moveStudentsBody.safeParse({ membershipIds: [], classroomId: 'c1' }).success).toBe(
      false,
    );
    expect(
      moveStudentsBody.safeParse({
        membershipIds: Array.from({ length: 201 }, (_, i) => `m${i}`),
        classroomId: 'c1',
      }).success,
    ).toBe(false);
    expect(moveStudentsBody.safeParse({ membershipIds: ['m1'] }).success).toBe(false);
  });
});

describe('searching past records', () => {
  it('takes an optional search and class, and bounds the search', () => {
    expect(pastRecordsQuery.parse({})).toEqual({});
    expect(pastRecordsQuery.parse({ q: ' 2026001 ', classroomId: 'c1' })).toEqual({
      q: '2026001',
      classroomId: 'c1',
    });
    expect(pastRecordsQuery.safeParse({ q: 'x'.repeat(81) }).success).toBe(false);
  });
});
