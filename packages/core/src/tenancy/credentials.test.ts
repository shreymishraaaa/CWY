import { describe, expect, it } from 'vitest';
import { normalizeLoginIdentifier } from '@cwy/config';
import { generateTemporaryPassword, studentTemporaryPassword } from './credentials';

describe('a school student’s temporary password', () => {
  it('is their admission number, read exactly as the sign-in ID is', () => {
    expect(studentTemporaryPassword(' AB 2026/01 ')).toBe('ab 2026/01');
    // One rule for both, or a student added as "AB123" signs in with an ID that
    // matches and a password that does not.
    for (const raw of ['2026001', 'A/2026/045', '  Xy​12 ']) {
      expect(studentTemporaryPassword(raw)).toBe(normalizeLoginIdentifier(raw));
    }
  });

  it('is nothing for an admission number that is empty once cleaned', () => {
    expect(studentTemporaryPassword('   ')).toBeNull();
  });
});

describe('a generated temporary password', () => {
  it('stays long enough, and carries a special character, for any rule a person must meet', () => {
    const password = generateTemporaryPassword();
    expect(password).toMatch(/^([A-Z2-9]{4}-){3}[A-Z2-9]{4}$/);
    expect(password.length).toBeGreaterThanOrEqual(12);
  });
});
