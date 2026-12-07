import { describe, expect, it } from 'vitest';
import {
  parseRoster,
  parseStaffRoster,
  ROSTER_COLUMN_GUIDE,
  ROSTER_COLUMNS,
  STAFF_COLUMN_GUIDE,
  STAFF_COLUMNS,
  staffSample,
  studentSample,
  toCsv,
} from './rosterImport';
const row = 'Aarav Sharma,cbse-grade-10_a,2026001,12';
describe('roster CSV import', () => {
  it('accepts a BOM, header, CRLF, blank lines and leading zeros in IDs', () => {
    const parsed = parseRoster(
      `\uFEFFName,Class code,Admission number,Roll number\r\n\r\nAarav,cbse-grade-10_a,001,7\r\n`,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.students).toHaveLength(1);
    expect(parsed.students[0]).toMatchObject({ admissionNumber: '001', rollNumber: '7' });
  });
  it('takes the admission number alone — the roll number is optional', () => {
    const parsed = parseRoster(
      'Aarav Sharma,cbse-grade-10_a,2026001\nDiya,cbse-grade-10_a,2026002,',
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.students.map((s) => [s.admissionNumber, s.rollNumber])).toEqual([
      ['2026001', undefined],
      ['2026002', undefined],
    ]);
  });
  it('preserves commas and escaped quotes inside quoted fields', () => {
    const parsed = parseRoster('"Sharma, Aarav ""AJ""",cbse-grade-10_a,"A/2026,01"');
    expect(parsed.errors).toEqual([]);
    expect(parsed.students[0]).toMatchObject({
      name: 'Sharma, Aarav "AJ"',
      admissionNumber: 'a/2026,01',
    });
  });
  it('accepts a spreadsheet paste with commas inside tab-separated fields', () => {
    const parsed = parseRoster('\nSharma, Aarav\tcbse-grade-10_a\t2026001\t12');
    expect(parsed.errors).toEqual([]);
    expect(parsed.students[0]).toMatchObject({ name: 'Sharma, Aarav', rollNumber: '12' });
  });
  it('reports missing columns instead of silently dropping the student', () => {
    const parsed = parseRoster(`${row}\nStudent two,cbse-grade-10_a`);
    expect(parsed.students).toHaveLength(1);
    expect(parsed.errors[0]).toContain('Row 2: expected name, class code and admission number');
  });
  it('refuses extra columns rather than guessing what they are', () => {
    expect(parseRoster(`${row},extra`).errors).toHaveLength(1);
  });
  it('refuses a file made for the old import, whose fourth column was a password', () => {
    const parsed = parseRoster(
      'Name,Class code,Student ID,Password\nAarav,cbse-grade-10_a,001,secret-2026',
    );
    expect(parsed.students).toHaveLength(0);
    expect(parsed.errors[0]).toContain('Password column');
    expect(parsed.errors.join(' ')).not.toContain('secret-2026');
  });
  it('rejects unclosed quotes and trailing characters outside quotes', () => {
    expect(parseRoster('"Aarav,cbse-grade-10_a,001').errors[0]).toContain('not closed');
    expect(parseRoster('"Aarav"oops,cbse-grade-10_a,001').errors[0]).toContain('unexpected');
  });
  it('keeps a valid student whose name happens to be Name', () => {
    expect(parseRoster('Name,cbse-grade-10_a,001').students).toHaveLength(1);
  });
});

describe('staff CSV import', () => {
  it('reads a header, a plain name-and-email row, and a full teacher row', () => {
    const parsed = parseStaffRoster(
      [
        'Name,Email,Role,Class code,Subjects,Class teacher',
        'Asha Rao,asha@school.test',
        'Vikram Iyer,vikram@school.test,Teacher,cbse-grade-10_a,Mathematics; Science,Yes',
      ].join('\n'),
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.staff).toHaveLength(2);
    expect(parsed.staff[0]).toMatchObject({ role: 'TEACHER', subjects: [], classTeacher: false });
    expect(parsed.staff[1]).toMatchObject({
      classroomCode: 'cbse-grade-10_a',
      subjects: ['Mathematics', 'Science'],
      classTeacher: true,
    });
  });
  it('treats Admin and Principal as the school admin role', () => {
    const parsed = parseStaffRoster(
      'Meera,meera@school.test,Principal\nRavi,ravi@school.test,admin',
    );
    expect(parsed.staff.map((row) => row.role)).toEqual(['SCHOOL_ADMIN', 'SCHOOL_ADMIN']);
  });
  it('splits a quoted comma list of subjects', () => {
    const parsed = parseStaffRoster(
      'Asha,asha@school.test,,cbse-grade-10_a,"Mathematics, Science"',
    );
    expect(parsed.staff[0]?.subjects).toEqual(['Mathematics', 'Science']);
  });
  it('reports bad roles, yes/no values, emails and subjects without a class', () => {
    const parsed = parseStaffRoster(
      [
        'A,a@school.test,Clerk',
        'B,b@school.test,Teacher,cbse-grade-10_a,,Maybe',
        'C,not-an-email',
        'D,d@school.test,Teacher,,Mathematics',
        'E,e@school.test,Admin,cbse-grade-10_a,Mathematics',
      ].join('\n'),
    );
    expect(parsed.staff).toHaveLength(0);
    expect(parsed.errors).toHaveLength(5);
    expect(parsed.errors[0]).toContain('Row 1: role');
    expect(parsed.errors[1]).toContain('Row 2: class teacher');
    expect(parsed.errors[2]).toContain('Row 3: email');
    expect(parsed.errors[3]).toContain('Row 4: classroomCode');
    expect(parsed.errors[4]).toContain('Only a teacher');
  });
  it('refuses a row with only a name, or too many columns', () => {
    expect(parseStaffRoster('Just a name').errors[0]).toContain('expected a name and an email');
    expect(parseStaffRoster('A,a@school.test,Teacher,x,y,No,extra').errors).toHaveLength(1);
  });
});

describe('sample import files', () => {
  it('the student sample parses cleanly, in the school’s own codes', () => {
    const parsed = parseRoster(toCsv(studentSample(['cbse-grade-9_a'])));
    expect(parsed.errors).toEqual([]);
    expect(parsed.students).toHaveLength(4);
    expect(new Set(parsed.students.map((row) => row.classroomCode))).toEqual(
      new Set(['cbse-grade-9_a']),
    );
  });
  it('the staff sample parses cleanly, with or without the school’s classes', () => {
    for (const sample of [staffSample([], []), staffSample(['x_a', 'x_b'], ['Physics'])]) {
      const parsed = parseStaffRoster(toCsv(sample));
      expect(parsed.errors).toEqual([]);
      expect(parsed.staff).toHaveLength(5);
    }
  });
  it('documents every column the parsers read, in order', () => {
    expect(Object.keys(ROSTER_COLUMN_GUIDE)).toEqual([...ROSTER_COLUMNS]);
    expect(Object.keys(STAFF_COLUMN_GUIDE)).toEqual([...STAFF_COLUMNS]);
  });
});
