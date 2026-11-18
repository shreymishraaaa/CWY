import { describe, expect, it } from 'vitest';
import { PASSWORD_MIN_LENGTH } from '../constants';
import { PASSWORD_RULES, passwordProblem, passwordStrength } from './password';
import { changePasswordBody, createStudentBody, importStudentRow, zPassword } from './tenancy';

describe('the password a person chooses', () => {
  it('needs at least twelve characters and a special character', () => {
    expect(PASSWORD_MIN_LENGTH).toBe(12);
    expect(passwordProblem('short!')).toContain('at least 12');
    expect(passwordProblem('twelvelettersonly')).toContain('special character');
    expect(passwordProblem('blue-kite-river')).toBeNull();
    expect(passwordProblem('Pr@tham2026xy')).toBeNull();
  });

  it('counts characters as a person types them, not as bytes', () => {
    // Eleven characters, one of them ₹ — still short.
    expect(passwordProblem('₹abcdefghij')).toContain('at least 12');
    expect(passwordProblem('₹abcdefghijk')).toBeNull();
  });

  it('does not count a space as the special character', () => {
    expect(passwordProblem('four words long enough')).toContain('special character');
  });

  it('is the rule the server checks — the first one broken, in the form’s words', () => {
    const parsed = zPassword.safeParse('short');
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toBe(PASSWORD_RULES[0]!.problem);
    expect(
      changePasswordBody.safeParse({ currentPassword: '2026001', newPassword: 'blue-kite-river' })
        .success,
    ).toBe(true);
  });
});

describe('how strong a password looks', () => {
  it('rises with length and variety', () => {
    const levels = ['abc', 'abcdefghij!', 'Kite-River-2026', 'Kite-River-Mango-Lamp-2026!'].map(
      (password) => passwordStrength(password).level,
    );
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(levels[0]).toBe(0);
    expect(levels[3]).toBe(4);
  });

  it('is never better than weak while a rule is broken', () => {
    const strength = passwordStrength('averyveryverylongpasswordwithoutsymbols');
    expect(strength.meetsRules).toBe(false);
    expect(strength.level).toBeLessThanOrEqual(1);
  });

  it('marks down runs, repeats, common words and the person’s own details', () => {
    // The same characters, so only the pattern differs.
    const bits = (password: string, avoid: string[] = []) => passwordStrength(password, avoid).bits;
    expect(bits('Qz1234567#Lp')).toBeLessThan(bits('Qz7351624#Lp'));
    expect(bits('Qz7777777#Lp')).toBeLessThan(bits('Qz7351624#Lp'));
    expect(bits('Password@2026')).toBeLessThan(bits('Pswdroas@6202'));
    expect(bits('Mx7#qLt9pWz2', ['mx7#ql'])).toBeLessThan(bits('Mx7#qLt9pWz2'));
    // An admission number inside the password is the first thing anyone tries.
    expect(passwordStrength('2026001@school', ['2026001']).level).toBeLessThanOrEqual(1);
  });

  it('says nothing is typed as too weak', () => {
    expect(passwordStrength('')).toMatchObject({
      level: 0,
      label: 'Too weak',
      meetsRules: false,
      bits: 0,
    });
  });
});

describe('a student is added by admission number', () => {
  it('takes no password: the admission number is the first one', () => {
    const parsed = createStudentBody.safeParse({
      name: 'Aarav Sharma',
      admissionNumber: ' AB 2026/01 ',
      classroomId: 'c1',
      password: 'ignored',
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({ admissionNumber: 'ab 2026/01' });
    expect(parsed.data).not.toHaveProperty('password');
  });

  it('imports name, class and admission number, with an optional roll number', () => {
    expect(
      importStudentRow.parse({ name: 'Diya', classroomCode: 'x_a', admissionNumber: '2026002' }),
    ).toEqual({
      name: 'Diya',
      classroomCode: 'x_a',
      admissionNumber: '2026002',
      rollNumber: undefined,
    });
    expect(
      importStudentRow.parse({
        name: 'Diya',
        classroomCode: 'x_a',
        admissionNumber: '2026002',
        rollNumber: ' 7 ',
      }).rollNumber,
    ).toBe('7');
  });
});
