/**
 * Object-key ownership.
 *
 * The prefix check IS the ownership check for uploads: a client hands the API an
 * `s3Key` it claims to own, and this is the only thing standing between that
 * claim and reading another student's scanned answer.
 */

import { describe, expect, it } from 'vitest';
import { doubtKey, isKeyOwnedBy, paperKey, presignPut, S3_ENV, scanKey } from './index';

const USER = 'user_abc123';
const OTHER = 'user_xyz789';

describe('key construction', () => {
  it('scopes a scan key to the user, paper and question', () => {
    const key = scanKey({
      userId: USER,
      studentPaperId: 'sp1',
      questionId: 'q1',
      contentType: 'image/jpeg',
    });
    expect(key).toMatch(
      new RegExp(`^${S3_ENV}/scans/${USER}/sp1/q1/[0-9a-f-]{36}\\.jpg$`),
    );
  });

  it('maps each allowed content type to its extension', () => {
    const of = (contentType: string): string =>
      doubtKey({ userId: USER, contentType }).split('.').pop()!;
    expect(of('image/jpeg')).toBe('jpg');
    expect(of('image/png')).toBe('png');
    expect(of('image/webp')).toBe('webp');
    expect(of('image/heic')).toBe('heic');
  });

  it('refuses a content type outside the allowlist', () => {
    expect(() => doubtKey({ userId: USER, contentType: 'image/gif' })).toThrow(
      /Unsupported content type/,
    );
    // An SVG upload would be an XSS vector served from the bucket origin.
    expect(() => doubtKey({ userId: USER, contentType: 'image/svg+xml' })).toThrow();
  });

  it('generates unique keys for repeated uploads', () => {
    const a = doubtKey({ userId: USER, contentType: 'image/png' });
    const b = doubtKey({ userId: USER, contentType: 'image/png' });
    expect(a).not.toBe(b);
  });

  it('scopes a paper key to the teacher', () => {
    expect(paperKey({ teacherId: USER })).toMatch(
      new RegExp(`^${S3_ENV}/papers/${USER}/[0-9a-f-]{36}\\.pdf$`),
    );
  });
});

describe('presigned uploads', () => {
  it('signs every new object with the public-read ACL', async () => {
    const uploadUrl = await presignPut(
      `${S3_ENV}/doubts/${USER}/public-read-test.png`,
      'image/png',
    );

    expect(new URL(uploadUrl).searchParams.get('x-amz-acl')).toBe('public-read');
  });
});

describe('isKeyOwnedBy', () => {
  it('accepts a key under the user’s own prefix', () => {
    expect(isKeyOwnedBy(`${S3_ENV}/scans/${USER}/sp1/q1/a.jpg`, USER, 'scans')).toBe(
      true,
    );
    expect(isKeyOwnedBy(`${S3_ENV}/doubts/${USER}/a.png`, USER, 'doubts')).toBe(true);
  });

  it('rejects another user’s key', () => {
    expect(isKeyOwnedBy(`${S3_ENV}/scans/${OTHER}/sp1/q1/a.jpg`, USER, 'scans')).toBe(
      false,
    );
  });

  it('rejects a mismatched prefix even for the right user', () => {
    // A doubt key must not be accepted where a scan key is expected.
    expect(isKeyOwnedBy(`${S3_ENV}/doubts/${USER}/a.png`, USER, 'scans')).toBe(false);
  });

  it('rejects traversal attempts', () => {
    expect(
      isKeyOwnedBy(`${S3_ENV}/scans/${USER}/../${OTHER}/a.jpg`, USER, 'scans'),
    ).toBe(false);
    expect(isKeyOwnedBy(`/${S3_ENV}/scans/${USER}/a.jpg`, USER, 'scans')).toBe(false);
  });

  it('rejects a user-id prefix that is merely a string prefix of another', () => {
    // "user_abc" must not match a key belonging to "user_abc123".
    expect(
      isKeyOwnedBy(`${S3_ENV}/scans/${USER}/sp1/q1/a.jpg`, 'user_abc', 'scans'),
    ).toBe(false);
  });

  it('rejects empty and nullish keys', () => {
    expect(isKeyOwnedBy('', USER, 'scans')).toBe(false);
    expect(isKeyOwnedBy(undefined as unknown as string, USER, 'scans')).toBe(false);
  });

  it('rejects a key that only mentions the prefix later on', () => {
    expect(isKeyOwnedBy(`public/${S3_ENV}/scans/${USER}/a.jpg`, USER, 'scans')).toBe(
      false,
    );
  });

  it('rejects a key from another environment', () => {
    const anotherEnvironment = S3_ENV === 'production' ? 'development' : 'production';
    expect(isKeyOwnedBy(`${anotherEnvironment}/scans/${USER}/a.jpg`, USER, 'scans')).toBe(false);
  });
});
