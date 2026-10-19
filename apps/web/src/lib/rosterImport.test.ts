import { describe, expect, it } from 'vitest';
import { parseRoster } from './rosterImport';
const row = 'Aarav Sharma,cbse-grade-10_a,001,FirstTerm123!';
describe('roster CSV import', () => {
  it('accepts a BOM, header, CRLF, blank lines and leading zeros in IDs', () => {
    const parsed = parseRoster(`\uFEFFName,Class code,Roll number,Password\r\n\r\n${row}\r\n`);
    expect(parsed.errors).toEqual([]);
    expect(parsed.students).toHaveLength(1);
    expect(parsed.students[0]?.loginId).toBe('001');
  });
  it('preserves commas and escaped quotes inside quoted fields', () => {
    const parsed = parseRoster('"Sharma, Aarav ""AJ""",cbse-grade-10_a,001,"First,Term123!"');
    expect(parsed.errors).toEqual([]);
    expect(parsed.students[0]).toMatchObject({
      name: 'Sharma, Aarav "AJ"',
      password: 'First,Term123!',
    });
  });
  it('accepts a spreadsheet paste with commas inside tab-separated fields', () => {
    const parsed = parseRoster('\nSharma, Aarav\tcbse-grade-10_a\t001\tFirst,Term123!');
    expect(parsed.errors).toEqual([]);
    expect(parsed.students[0]).toMatchObject({ name: 'Sharma, Aarav', password: 'First,Term123!' });
  });
  it('reports missing columns instead of silently dropping the student', () => {
    const parsed = parseRoster(`${row}\nStudent two,cbse-grade-10_a,002`);
    expect(parsed.students).toHaveLength(1);
    expect(parsed.errors[0]).toContain('Row 2: expected four columns');
  });
  it('refuses extra columns rather than truncating a password', () => {
    expect(parseRoster(`${row},extra`).errors).toHaveLength(1);
  });
  it('uses the shared API contract for invalid fields without echoing credentials', () => {
    const parsed = parseRoster('Aarav,cbse-grade-10_a,001,secret');
    expect(parsed.errors[0]).toContain('password');
    expect(parsed.errors.join(' ')).not.toContain('secret');
    expect(parsed.students).toHaveLength(0);
  });
  it('rejects unclosed quotes and trailing characters outside quotes', () => {
    expect(parseRoster('"Aarav,cbse-grade-10_a,001,FirstTerm123!').errors[0]).toContain(
      'not closed',
    );
    expect(parseRoster('"Aarav"oops,cbse-grade-10_a,001,FirstTerm123!').errors[0]).toContain(
      'unexpected',
    );
  });
  it('keeps a valid student whose name happens to be Name', () => {
    expect(parseRoster('Name,cbse-grade-10_a,001,FirstTerm123!').students).toHaveLength(1);
  });
});
