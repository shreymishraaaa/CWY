/**
 * Object-key ownership.
 *
 * The prefix check IS the ownership check for uploads: a client hands the API an
 * `s3Key` it claims to own, and this is the only thing standing between that
 * claim and reading another student's scanned answer.
 *
 * With tenancy the prefix carries two independent facts — the workspace and the
 * user — and both have to hold. The cross-tenant cases below are the ones that
 * did not exist before: a student who leaves one school for another keeps their
 * user id, so a key from the old workspace would otherwise still validate.
 */

import { describe, expect, it } from 'vitest';
import {
  bookKey,
  doubtKey,
  handwritingKey,
  isKeyOwnedBy,
  paperKey,
  pastPaperKey,
  presignPut,
  S3_ENV,
  scanKey,
} from './index';

const TENANT = 'tnt_school1';
const OTHER_TENANT = 'tnt_school2';
const USER = 'user_abc123';
const OTHER = 'user_xyz789';

describe('key construction', () => {
  it('scopes a scan key to the tenant, user, paper and question', () => {
    const key = scanKey({
      tenantId: TENANT,
      userId: USER,
      studentPaperId: 'sp1',
      questionId: 'q1',
      contentType: 'image/jpeg',
    });
    expect(key).toMatch(
      new RegExp(`^${S3_ENV}/tenants/${TENANT}/scans/${USER}/sp1/q1/[0-9a-f-]{36}\\.jpg$`),
    );
  });

  it('names a page of an answer by its place in the series', () => {
    const page = (n: number) =>
      scanKey({
        tenantId: TENANT,
        userId: USER,
        studentPaperId: 'sp1',
        questionId: 'q1',
        contentType: 'image/jpeg',
        page: n,
      });
    expect(page(3)).toMatch(
      new RegExp(`^${S3_ENV}/tenants/${TENANT}/scans/${USER}/sp1/q1/page-03-[0-9a-f-]{36}[.]jpg$`),
    );
    expect(page(10)).toMatch(/[/]page-10-[0-9a-f-]{36}[.]jpg$/);
    // Still the student's own key: the name never moves the prefix.
    expect(isKeyOwnedBy(page(1), TENANT, USER, 'scans')).toBe(true);
  });

  it('puts the tenant above the category so one prefix bounds a workspace', () => {
    // A per-tenant export or deletion has to be expressible as a single prefix
    // operation rather than a bucket scan.
    const scan = scanKey({
      tenantId: TENANT,
      userId: USER,
      studentPaperId: 'sp1',
      questionId: 'q1',
      contentType: 'image/png',
    });
    const doubt = doubtKey({ tenantId: TENANT, userId: USER, contentType: 'image/png' });
    const paper = paperKey({ tenantId: TENANT, teacherId: USER });
    for (const key of [scan, doubt, paper]) {
      expect(key.startsWith(`${S3_ENV}/tenants/${TENANT}/`)).toBe(true);
    }
  });

  it('maps each allowed content type to its extension', () => {
    const of = (contentType: string): string =>
      doubtKey({ tenantId: TENANT, userId: USER, contentType }).split('.').pop()!;
    expect(of('image/jpeg')).toBe('jpg');
    expect(of('image/png')).toBe('png');
    expect(of('image/webp')).toBe('webp');
    expect(of('image/heic')).toBe('heic');
  });

  it('refuses a content type outside the allowlist', () => {
    expect(() =>
      doubtKey({ tenantId: TENANT, userId: USER, contentType: 'image/gif' }),
    ).toThrow(/Unsupported content type/);
    // An SVG upload would be an XSS vector served from the bucket origin.
    expect(() =>
      doubtKey({ tenantId: TENANT, userId: USER, contentType: 'image/svg+xml' }),
    ).toThrow();
  });

  it('generates unique keys for repeated uploads', () => {
    const a = doubtKey({ tenantId: TENANT, userId: USER, contentType: 'image/png' });
    const b = doubtKey({ tenantId: TENANT, userId: USER, contentType: 'image/png' });
    expect(a).not.toBe(b);
  });

  it('scopes a paper key to the tenant and teacher', () => {
    expect(paperKey({ tenantId: TENANT, teacherId: USER })).toMatch(
      new RegExp(`^${S3_ENV}/tenants/${TENANT}/papers/${USER}/[0-9a-f-]{36}\\.pdf$`),
    );
  });

  it('round-trips: every generated key validates under its own owner', () => {
    // The builder and the validator derive from one prefix function, and this is
    // the property that guarantees it stays that way — a divergence produces an
    // upload that succeeds and can then never be read back.
    const scan = scanKey({
      tenantId: TENANT,
      userId: USER,
      studentPaperId: 'sp1',
      questionId: 'q1',
      contentType: 'image/jpeg',
    });
    expect(isKeyOwnedBy(scan, TENANT, USER, 'scans')).toBe(true);

    const doubt = doubtKey({ tenantId: TENANT, userId: USER, contentType: 'image/png' });
    expect(isKeyOwnedBy(doubt, TENANT, USER, 'doubts')).toBe(true);

    const paper = paperKey({ tenantId: TENANT, teacherId: USER });
    expect(isKeyOwnedBy(paper, TENANT, USER, 'papers')).toBe(true);

    const pastPaper = pastPaperKey({ tenantId: TENANT, operatorId: USER });
    expect(isKeyOwnedBy(pastPaper, TENANT, USER, 'past-papers')).toBe(true);
  });

  it('keeps a platform past paper and a teacher paper apart', () => {
    // A teacher's upload must never be registered as a paper for every school.
    const teacher = paperKey({ tenantId: TENANT, teacherId: USER });
    const platform = pastPaperKey({ tenantId: TENANT, operatorId: USER });
    expect(platform).toMatch(
      new RegExp(`^${S3_ENV}/tenants/${TENANT}/past-papers/${USER}/[0-9a-f-]{36}\\.pdf$`),
    );
    expect(isKeyOwnedBy(teacher, TENANT, USER, 'past-papers')).toBe(false);
    expect(isKeyOwnedBy(platform, TENANT, USER, 'papers')).toBe(false);
  });

  it('keeps a handwriting picture to its operator, and apart from a student’s scan', () => {
    // The reader fetches only a key under the caller's own prefix, so another
    // operator's picture — or any scan or doubt photo — is never read with it.
    const picture = handwritingKey({
      tenantId: TENANT,
      operatorId: USER,
      contentType: 'image/png',
    });
    expect(picture).toMatch(
      new RegExp(`^${S3_ENV}/tenants/${TENANT}/handwriting/${USER}/[0-9a-f-]{36}\\.png$`),
    );
    expect(isKeyOwnedBy(picture, TENANT, USER, 'handwriting')).toBe(true);
    expect(isKeyOwnedBy(picture, TENANT, OTHER, 'handwriting')).toBe(false);
    expect(isKeyOwnedBy(picture, OTHER_TENANT, USER, 'handwriting')).toBe(false);

    const doubt = doubtKey({ tenantId: TENANT, userId: USER, contentType: 'image/png' });
    expect(isKeyOwnedBy(doubt, TENANT, USER, 'handwriting')).toBe(false);
  });
});

describe('class books', () => {
  // A book is owned by a classroom, not a person: the owner segment is the
  // class id, and the prefix check answers "this school, this class".
  const ROOM = 'class_10a';
  const OTHER_ROOM = 'class_10b';

  it('scopes a book key to the tenant and the classroom', () => {
    expect(bookKey({ tenantId: TENANT, classroomId: ROOM })).toMatch(
      new RegExp(`^${S3_ENV}/tenants/${TENANT}/books/${ROOM}/[0-9a-f-]{36}\\.pdf$`),
    );
  });

  it('round-trips under its own tenant and classroom', () => {
    const key = bookKey({ tenantId: TENANT, classroomId: ROOM });
    expect(isKeyOwnedBy(key, TENANT, ROOM, 'books')).toBe(true);
  });

  it('rejects the same classroom id under another tenant', () => {
    const key = bookKey({ tenantId: OTHER_TENANT, classroomId: ROOM });
    expect(isKeyOwnedBy(key, TENANT, ROOM, 'books')).toBe(false);
  });

  it('rejects another classroom’s book in the same tenant', () => {
    const key = bookKey({ tenantId: TENANT, classroomId: OTHER_ROOM });
    expect(isKeyOwnedBy(key, TENANT, ROOM, 'books')).toBe(false);
    // Nor does a class id that is merely a string prefix of another match.
    const longer = bookKey({ tenantId: TENANT, classroomId: `${ROOM}x` });
    expect(isKeyOwnedBy(longer, TENANT, ROOM, 'books')).toBe(false);
  });

  it('rejects traversal out of the classroom prefix', () => {
    expect(
      isKeyOwnedBy(
        `${S3_ENV}/tenants/${TENANT}/books/${ROOM}/../${OTHER_ROOM}/a.pdf`,
        TENANT,
        ROOM,
        'books',
      ),
    ).toBe(false);
    expect(
      isKeyOwnedBy(
        `${S3_ENV}/tenants/${TENANT}/books/${ROOM}/../../../${OTHER_TENANT}/books/${ROOM}/a.pdf`,
        TENANT,
        ROOM,
        'books',
      ),
    ).toBe(false);
  });

  it('keeps a book and a teacher paper apart', () => {
    // A paper key can never be registered as a book, nor the other way round.
    const paper = paperKey({ tenantId: TENANT, teacherId: ROOM });
    const book = bookKey({ tenantId: TENANT, classroomId: ROOM });
    expect(isKeyOwnedBy(paper, TENANT, ROOM, 'books')).toBe(false);
    expect(isKeyOwnedBy(book, TENANT, ROOM, 'papers')).toBe(false);
  });
});

describe('presigned uploads', () => {
  it('leaves new objects private', async () => {
    const uploadUrl = await presignPut(
      `${S3_ENV}/tenants/${TENANT}/doubts/${USER}/private-test.png`,
      'image/png',
    );

    expect(new URL(uploadUrl).searchParams.get('x-amz-acl')).toBeNull();
  });

  it('signs a declared size, so S3 refuses a body of any other length', async () => {
    const uploadUrl = await presignPut(
      `${S3_ENV}/tenants/${TENANT}/papers/${USER}/sized.pdf`,
      'application/pdf',
      { contentLength: 1234 },
    );

    const signed = new URL(uploadUrl).searchParams.get('X-Amz-SignedHeaders') ?? '';
    expect(signed.split(';')).toContain('content-length');
  });
});

describe('isKeyOwnedBy', () => {
  it('accepts a key under the caller’s own tenant and user prefix', () => {
    expect(
      isKeyOwnedBy(`${S3_ENV}/tenants/${TENANT}/scans/${USER}/sp1/q1/a.jpg`, TENANT, USER, 'scans'),
    ).toBe(true);
    expect(
      isKeyOwnedBy(`${S3_ENV}/tenants/${TENANT}/doubts/${USER}/a.png`, TENANT, USER, 'doubts'),
    ).toBe(true);
  });

  it('rejects another user’s key within the same tenant', () => {
    expect(
      isKeyOwnedBy(`${S3_ENV}/tenants/${TENANT}/scans/${OTHER}/sp1/q1/a.jpg`, TENANT, USER, 'scans'),
    ).toBe(false);
  });

  // The case tenancy introduced: same person, different workspace.
  it('rejects the SAME user’s key from another tenant', () => {
    expect(
      isKeyOwnedBy(
        `${S3_ENV}/tenants/${OTHER_TENANT}/scans/${USER}/sp1/q1/a.jpg`,
        TENANT,
        USER,
        'scans',
      ),
    ).toBe(false);
  });

  it('rejects a tenant id that is merely a string prefix of another', () => {
    expect(
      isKeyOwnedBy(`${S3_ENV}/tenants/${TENANT}/scans/${USER}/a.jpg`, 'tnt_school', USER, 'scans'),
    ).toBe(false);
  });

  it('rejects a mismatched category even for the right tenant and user', () => {
    // A doubt key must not be accepted where a scan key is expected.
    expect(
      isKeyOwnedBy(`${S3_ENV}/tenants/${TENANT}/doubts/${USER}/a.png`, TENANT, USER, 'scans'),
    ).toBe(false);
  });

  it('rejects traversal attempts', () => {
    expect(
      isKeyOwnedBy(
        `${S3_ENV}/tenants/${TENANT}/scans/${USER}/../${OTHER}/a.jpg`,
        TENANT,
        USER,
        'scans',
      ),
    ).toBe(false);
    // Traversal out of the tenant segment specifically.
    expect(
      isKeyOwnedBy(
        `${S3_ENV}/tenants/${TENANT}/scans/${USER}/../../../${OTHER_TENANT}/scans/${USER}/a.jpg`,
        TENANT,
        USER,
        'scans',
      ),
    ).toBe(false);
    expect(
      isKeyOwnedBy(`/${S3_ENV}/tenants/${TENANT}/scans/${USER}/a.jpg`, TENANT, USER, 'scans'),
    ).toBe(false);
  });

  it('rejects a user-id prefix that is merely a string prefix of another', () => {
    // "user_abc" must not match a key belonging to "user_abc123".
    expect(
      isKeyOwnedBy(
        `${S3_ENV}/tenants/${TENANT}/scans/${USER}/sp1/q1/a.jpg`,
        TENANT,
        'user_abc',
        'scans',
      ),
    ).toBe(false);
  });

  it('rejects empty and nullish keys', () => {
    expect(isKeyOwnedBy('', TENANT, USER, 'scans')).toBe(false);
    expect(isKeyOwnedBy(undefined as unknown as string, TENANT, USER, 'scans')).toBe(false);
  });

  it('rejects a key that only mentions the prefix later on', () => {
    expect(
      isKeyOwnedBy(
        `public/${S3_ENV}/tenants/${TENANT}/scans/${USER}/a.jpg`,
        TENANT,
        USER,
        'scans',
      ),
    ).toBe(false);
  });

  it('rejects a legacy pre-tenancy key', () => {
    // No `tenants/` segment. New writes are tenant-rooted, and the old shape
    // must not validate — accepting it would leave a permanent bypass of the
    // tenant half of the check.
    expect(isKeyOwnedBy(`${S3_ENV}/scans/${USER}/sp1/q1/a.jpg`, TENANT, USER, 'scans')).toBe(false);
  });

  it('rejects a key from another environment', () => {
    const anotherEnvironment = S3_ENV === 'production' ? 'development' : 'production';
    expect(
      isKeyOwnedBy(
        `${anotherEnvironment}/tenants/${TENANT}/scans/${USER}/a.jpg`,
        TENANT,
        USER,
        'scans',
      ),
    ).toBe(false);
  });
});
