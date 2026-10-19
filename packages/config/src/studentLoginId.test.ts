/**
 * A generated ID is printed on a slip and typed back by a child. One character
 * of disagreement between the generator and the login normalizer is a student
 * who cannot sign in, so these pin exact strings.
 */
import { describe, expect, it } from 'vitest';
import {
  pickStudentLoginId,
  studentLoginIdCandidates,
  studentLoginIdPrefix,
  studentLoginName,
  type StudentLoginIdInput,
} from './studentLoginId';
import { classifyLoginIdentifier, normalizeLoginIdentifier } from './constants';

const aarav: StudentLoginIdInput = {
  name: 'Aarav Sharma',
  schoolSlug: 'dps-rkp',
  rollNumber: '01',
  grade: 'TEN',
  section: 'A',
};

const firstN = (n: number, input = aarav) => {
  const out: string[] = [];
  for (const candidate of studentLoginIdCandidates(input)) {
    out.push(candidate);
    if (out.length === n) break;
  }
  return out;
};

describe('studentLoginName', () => {
  it('is first and last token, lower-cased', () => {
    expect(studentLoginName('Aarav Sharma')).toBe('aarav.sharma');
    expect(studentLoginName('  Aarav   Kumar  Sharma ')).toBe('aarav.sharma');
  });

  it('folds accents rather than dropping the letter', () => {
    expect(studentLoginName('Zoë Fernández')).toBe('zoe.fernandez');
    expect(studentLoginName('Ånya Müller')).toBe('anya.muller');
  });

  it('keeps only letters and digits in each part', () => {
    expect(studentLoginName("Rhea D'Souza")).toBe('rhea.dsouza');
    expect(studentLoginName('Mary-Jane Watson')).toBe('maryjane.watson');
  });

  it('stands a single-word name alone', () => {
    expect(studentLoginName('Kabir')).toBe('kabir');
    // A token that folds to nothing does not count as a second name.
    expect(studentLoginName('Kabir ॐ')).toBe('kabir');
  });

  it('falls back to "student" when nothing folds', () => {
    expect(studentLoginName('आरव')).toBe('student');
  });
});

describe('studentLoginIdCandidates', () => {
  it('starts with the plain form, roll as given', () => {
    expect(firstN(1)).toEqual(['aarav.sharma@dps-rkp_01']);
  });

  it('keeps leading zeros', () => {
    expect(firstN(1, { ...aarav, rollNumber: '007' })).toEqual(['aarav.sharma@dps-rkp_007']);
  });

  it('falls back to the class form, then numbered class forms', () => {
    expect(firstN(4)).toEqual([
      'aarav.sharma@dps-rkp_01',
      'aarav.sharma@dps-rkp_10a01',
      'aarav.sharma@dps-rkp_10a01-2',
      'aarav.sharma@dps-rkp_10a01-3',
    ]);
  });

  it('reads the grade through gradeLabel and tolerates no section', () => {
    expect(firstN(2, { ...aarav, grade: 'G9', section: null })[1]).toBe('aarav.sharma@dps-rkp_901');
    expect(firstN(2, { ...aarav, grade: 'TWELVE', section: 'Blue' })[1]).toBe(
      'aarav.sharma@dps-rkp_12blue01',
    );
  });

  it('single names use the name alone', () => {
    expect(firstN(1, { ...aarav, name: 'Kabir' })).toEqual(['kabir@dps-rkp_01']);
  });

  it('never exceeds what the normalizer keeps', () => {
    const long = {
      ...aarav,
      name: `${'a'.repeat(60)} ${'b'.repeat(60)}`,
      schoolSlug: 'x'.repeat(63),
    };
    for (const candidate of firstN(3, long)) {
      expect(candidate.length).toBeLessThanOrEqual(128);
      expect(candidate.endsWith('01') || /-\d+$/.test(candidate)).toBe(true);
    }
  });
});

describe('pickStudentLoginId', () => {
  it('takes the plain form when free', () => {
    expect(pickStudentLoginId(aarav, () => false)).toBe('aarav.sharma@dps-rkp_01');
  });

  it('uses the class form on a clash — two Aaravs with roll 01 in 10-A and 10-B', () => {
    const taken = new Set(['aarav.sharma@dps-rkp_01']);
    expect(pickStudentLoginId({ ...aarav, section: 'B' }, (id) => taken.has(id))).toBe(
      'aarav.sharma@dps-rkp_10b01',
    );
  });

  it('numbers the class form when even that is taken', () => {
    const taken = new Set([
      'aarav.sharma@dps-rkp_01',
      'aarav.sharma@dps-rkp_10a01',
      'aarav.sharma@dps-rkp_10a01-2',
    ]);
    expect(pickStudentLoginId(aarav, (id) => taken.has(id))).toBe('aarav.sharma@dps-rkp_10a01-3');
  });

  it('shares a prefix with every candidate, so one query finds the taken ones', () => {
    const prefix = studentLoginIdPrefix(aarav.name, aarav.schoolSlug);
    expect(prefix).toBe('aarav.sharma@dps-rkp_');
    for (const candidate of firstN(5)) expect(candidate.startsWith(prefix)).toBe(true);
  });
});

describe('a generated ID and the rest of the login path', () => {
  it('is already normalized, so it IS the lookup key', () => {
    for (const candidate of firstN(3, { ...aarav, name: 'Zoë Fernández' })) {
      expect(normalizeLoginIdentifier(candidate)).toBe(candidate);
    }
  });

  it('is classified as a username, not an email', () => {
    expect(classifyLoginIdentifier('aarav.sharma@dps-rkp_01')).toBe('USERNAME');
    expect(classifyLoginIdentifier('aarav.sharma@dps-rkp_10a01-2')).toBe('USERNAME');
    expect(classifyLoginIdentifier('priya@school.edu.in')).toBe('EMAIL');
    expect(classifyLoginIdentifier('1234')).toBe('ADMISSION_NUMBER');
  });
});
