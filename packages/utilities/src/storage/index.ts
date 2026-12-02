/**
 * S3 presigning and object-key handling.
 *
 * All file transfer is presigned URLs directly between the client and S3 — the
 * API validates ownership, key, content type and size, then signs. Express never
 * proxies or base64-encodes a file body.
 *
 * The LocalStack support is gone: no `S3_ENDPOINT`, no path-style addressing, and
 * no second "presign client" that rewrote the endpoint host from `localstack` to
 * `localhost` so browser signatures would match. Objects share a real bucket and
 * are isolated by the explicit S3_ENV prefix, so presigned URLs behave
 * identically in every environment.
 */

import { randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '@cwy/config';
import {
  UPLOAD_CONTENT_TYPES,
  storedQuestionImages,
  type QuestionImageDTO,
} from '@cwy/config/contracts';

export const S3_BUCKET = env.S3_BUCKET;
export const S3_ENV = env.S3_ENV;

let client: S3Client | null = null;

/** Lazy: constructing a client at import time would break the no-side-effects rule. */
export function s3(): S3Client {
  if (!client) {
    const config: S3ClientConfig = {
      region: env.AWS_REGION,
      // Since SDK 3.729 every request gets a CRC32 checksum by default — and a
      // presigned PUT is signed BEFORE the browser has the bytes, so it carried
      // the checksum of an empty body (`x-amz-checksum-crc32=AAAAAA==`) and S3
      // would reject the real upload. Checksums only where an operation demands
      // one; every transfer here is a presigned URL.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    };
    // Explicit credentials only when provided. Left unset, the SDK resolves an
    // instance/task role, which is what production uses.
    if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
      config.credentials = {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      };
    }
    client = new S3Client(config);
  }
  return client;
}

/**
 * Presigned PUT URL for a direct browser upload.
 *
 * Objects are private: every read goes through `presignGet` or a server-side
 * fetch, so a leaked key is not a permanent public link to a student's scan.
 *
 * `contentLength`, when the client declared a size, is signed into the URL —
 * S3 then refuses a body of any other length, so the size the route validated
 * is the size that lands. Image uploads declare none; their cap is enforced
 * where the bytes are read (`getObjectBytes`).
 */
export async function presignPut(
  key: string,
  contentType: string,
  options: { contentLength?: number; expiresIn?: number } = {},
): Promise<string> {
  return getSignedUrl(
    s3(),
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
      ContentType: contentType,
      ...(options.contentLength !== undefined ? { ContentLength: options.contentLength } : {}),
    }),
    { expiresIn: options.expiresIn ?? env.S3_PRESIGN_TTL_SECONDS },
  );
}

/**
 * Presigned GET URL for a direct browser download.
 *
 * `downloadName` makes S3 answer with `Content-Disposition: attachment`, so the
 * browser saves the file under the name it was uploaded with instead of the
 * object key's uuid. Signed into the URL, so a client cannot change it.
 */
export async function presignGet(
  key: string,
  expiresIn: number = env.S3_PRESIGN_TTL_SECONDS,
  options: { downloadName?: string } = {},
): Promise<string> {
  const disposition = options.downloadName
    ? attachmentDisposition(options.downloadName)
    : undefined;
  return getSignedUrl(
    s3(),
    new GetObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
      ...(disposition ? { ResponseContentDisposition: disposition } : {}),
    }),
    { expiresIn },
  );
}

/** `attachment; filename="…"; filename*=UTF-8''…` — an ASCII fallback plus the real name. */
function attachmentDisposition(name: string): string {
  const ascii = name
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_')
    .slice(0, 150);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name.slice(0, 150))}`;
}

/** An object larger than the cap its reader allows. */
export class ObjectTooLargeError extends Error {
  constructor(
    readonly key: string,
    readonly sizeBytes: number,
    readonly maxBytes: number,
  ) {
    super(`S3 object is ${sizeBytes} bytes, over the ${maxBytes}-byte limit: ${key}`);
    this.name = 'ObjectTooLargeError';
  }
}

/**
 * The stored size of an object, or null when there is none at that key.
 *
 * A presigned PUT is signed before the browser has the bytes, so the size a
 * client declared is only a claim. This is the server's own answer, checked
 * before a row is allowed to point at an upload.
 */
export async function getObjectSize(key: string): Promise<number | null> {
  try {
    const head = await s3().send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: key }));
    return head.ContentLength ?? 0;
  } catch (err) {
    const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 404 || (err as Error).name === 'NotFound') return null;
    throw err;
  }
}

/**
 * Fetch an object's bytes server-side. Used for scans, doubt photos and PDFs.
 *
 * `maxBytes` is required: this buffers the whole object, and the key names an
 * upload a client chose the size of. The length is checked from the GET's own
 * response headers before the body is read, so there is no window between a
 * size check and the read for the object to be replaced in.
 */
export async function getObjectBytes(key: string, maxBytes: number): Promise<Buffer> {
  const response = await s3().send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }));
  if (!response.Body) throw new Error(`S3 object has no body: ${key}`);
  const size = response.ContentLength;
  if (size === undefined || size > maxBytes) {
    // Drop the connection rather than draining gigabytes to discard them.
    (response.Body as { destroy?: () => void }).destroy?.();
    throw new ObjectTooLargeError(key, size ?? Number.NaN, maxBytes);
  }
  return Buffer.from(await response.Body.transformToByteArray());
}

/**
 * Delete one object. The caller has already established the key is theirs to
 * delete — it re-loaded the row holding it with the tenant in the query.
 */
export async function deleteObject(key: string): Promise<void> {
  await s3().send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: key }));
}

/** Upload bytes server-side. */
export async function putObject(key: string, body: Buffer, contentType: string): Promise<void> {
  await s3().send(
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );
}

// ─────────────────────────── Object keys ───────────────────────────
//
// Keys are environment-, TENANT- and user-scoped, and the prefix check IS the
// ownership check. Anything that accepts a client-supplied key must run it
// through `assertKeyOwnedBy` before fetching.
//
//     {environment}/tenants/{tenantId}/{category}/{userId}/…
//
// The tenant sits above the category so that a single prefix bounds everything
// one workspace owns — which is what makes a per-tenant lifecycle rule, export
// or deletion expressible as one S3 prefix operation rather than a scan.
//
// The API chooses every key. It never accepts one from the client; a key is
// only ever handed back to be uploaded to, then re-validated on the way in.

export type UploadContentType = keyof typeof UPLOAD_CONTENT_TYPES;

function extensionFor(contentType: string): string {
  const ext = UPLOAD_CONTENT_TYPES[contentType as UploadContentType];
  if (!ext) throw new Error(`Unsupported content type: ${contentType}`);
  return ext;
}

/**
 * `past-papers` is CWY's own: a platform operator's board-paper PDF, held in the
 * first-party workspace like everything CWY itself owns. A separate category
 * rather than `papers`, so a key a teacher uploaded can never be registered as
 * a paper for every school, and the other way round.
 *
 * `books` is the one category owned by a CLASSROOM rather than a person: a book
 * belongs to the class it was given to, not to whichever admin uploaded it, so
 * the owner segment is the classroom id and the prefix check answers "this
 * tenant, this class".
 *
 * `question-images` are the pictures that are part of a question: a figure the
 * worker cropped from an uploaded paper, or an image a teacher added. Owned by
 * the person who put it there, and readable by the whole WORKSPACE: a draft is
 * shared by everyone who may edit it, so a picture is checked against the
 * tenant (`isQuestionImageKeyOf`), not the uploader.
 *
 * `handwriting` is a picture a super admin hands the platform console's
 * handwriting reader. CWY's own, so it sits in the first-party workspace under
 * the operator, and it lives only until it has been read.
 */
export type ObjectCategory =
  'scans' | 'doubts' | 'papers' | 'past-papers' | 'books' | 'question-images' | 'handwriting';

/** Everything one workspace holds in one category. */
function categoryPrefix(tenantId: string, category: ObjectCategory): string {
  return `${S3_ENV}/tenants/${tenantId}/${category}/`;
}

/**
 * The one place a key prefix is constructed.
 *
 * Every builder and the ownership check derive from this single function, so a
 * key can never be written in a shape the validator does not recognise — the
 * failure mode when the two were written out separately is an upload that
 * succeeds and then can never be read back.
 */
function ownerPrefix(tenantId: string, category: ObjectCategory, userId: string): string {
  return `${categoryPrefix(tenantId, category)}${userId}/`;
}

/**
 * `{env}/tenants/{tenantId}/scans/{userId}/{studentPaperId}/{questionId}/page-{nn}-{uuid}.{ext}`
 * — `page-{nn}-` when the upload says which page of the answer it is (a client
 * from before pages does not). The order a page is graded in is
 * `Attempt.scanKeys`; the number in its name is that order as the page was
 * uploaded, so the stored files read in series too.
 */
export function scanKey({
  tenantId,
  userId,
  studentPaperId,
  questionId,
  contentType,
  page,
}: {
  tenantId: string;
  userId: string;
  studentPaperId: string;
  questionId: string;
  contentType: string;
  /** Which page of the answer this is, from 1. */
  page?: number;
}): string {
  const series = page ? `page-${String(page).padStart(2, '0')}-` : '';
  const name = `${series}${randomUUID()}.${extensionFor(contentType)}`;
  return `${ownerPrefix(tenantId, 'scans', userId)}${studentPaperId}/${questionId}/${name}`;
}

/** `{env}/tenants/{tenantId}/doubts/{userId}/{uuid}.{ext}` */
export function doubtKey({
  tenantId,
  userId,
  contentType,
}: {
  tenantId: string;
  userId: string;
  contentType: string;
}): string {
  return `${ownerPrefix(tenantId, 'doubts', userId)}${randomUUID()}.${extensionFor(contentType)}`;
}

/** `{env}/tenants/{tenantId}/papers/{teacherId}/{uuid}.pdf` — teacher paper uploads. */
export function paperKey({ tenantId, teacherId }: { tenantId: string; teacherId: string }): string {
  return `${ownerPrefix(tenantId, 'papers', teacherId)}${randomUUID()}.pdf`;
}

/** `{env}/tenants/{firstPartyTenantId}/past-papers/{operatorId}/{uuid}.pdf` — platform past papers. */
export function pastPaperKey({
  tenantId,
  operatorId,
}: {
  tenantId: string;
  operatorId: string;
}): string {
  return `${ownerPrefix(tenantId, 'past-papers', operatorId)}${randomUUID()}.pdf`;
}

/** `{env}/tenants/{firstPartyTenantId}/handwriting/{operatorId}/{uuid}.{ext}` — a picture to read. */
export function handwritingKey({
  tenantId,
  operatorId,
  contentType,
}: {
  tenantId: string;
  operatorId: string;
  contentType: string;
}): string {
  return `${ownerPrefix(tenantId, 'handwriting', operatorId)}${randomUUID()}.${extensionFor(contentType)}`;
}

/** `{env}/tenants/{tenantId}/books/{classroomId}/{uuid}.pdf` — a PDF book for one class. */
export function bookKey({
  tenantId,
  classroomId,
}: {
  tenantId: string;
  classroomId: string;
}): string {
  return `${ownerPrefix(tenantId, 'books', classroomId)}${randomUUID()}.pdf`;
}

/**
 * True when `key` sits under a prefix owned by this tenant AND this user — or,
 * for `books`, this classroom (the owner segment is the class's id).
 *
 * Both halves matter. Tenant alone would let one student read a classmate's
 * scan; user alone would let a student who moved schools present an old key and
 * have it accepted in the new workspace.
 *
 * Rejects traversal and absolute-ish keys outright rather than trying to
 * normalize them — a key containing `..` has no legitimate use here.
 */
export function isKeyOwnedBy(
  key: string,
  tenantId: string,
  userId: string,
  category: ObjectCategory,
): boolean {
  if (!key || key.includes('..') || key.startsWith('/')) return false;
  return key.startsWith(ownerPrefix(tenantId, category, userId));
}

/**
 * `{env}/tenants/{tenantId}/question-images/{userId}/{uuid}.{ext}` — a picture
 * that is part of a question, put there by `userId`: a teacher's upload, or the
 * figures the worker crops from a paper that teacher uploaded.
 */
export function questionImageKey({
  tenantId,
  userId,
  contentType,
}: {
  tenantId: string;
  userId: string;
  contentType: string;
}): string {
  return `${ownerPrefix(tenantId, 'question-images', userId)}${randomUUID()}.${extensionFor(contentType)}`;
}

/**
 * True when `key` is a question picture held by this WORKSPACE — anyone's in
 * it, because a draft is edited by more than its author. A row's pictures are
 * checked with this before they are saved: a key from another school is never
 * accepted, so it can never be signed for this one.
 */
export function isQuestionImageKeyOf(key: string, tenantId: string): boolean {
  if (!key || key.includes('..') || key.startsWith('/')) return false;
  return key.startsWith(categoryPrefix(tenantId, 'question-images'));
}

/**
 * How long a question picture's URL lasts. Longer than other reads: a paper is
 * opened once and sat for up to three hours, and a figure that expires before
 * its question is reached is a question the student cannot answer.
 */
const QUESTION_IMAGE_URL_TTL_SECONDS = 4 * 60 * 60;

/**
 * A question's stored pictures as a browser loads them — the student's shape:
 * a URL, the size and which choice it is, no key. What does not parse is
 * dropped, so a malformed entry is a missing picture, never a failed paper.
 */
export async function signedQuestionImages(raw: unknown): Promise<QuestionImageDTO[]> {
  return Promise.all(
    storedQuestionImages(raw).map(async ({ key, width, height, alt, option }) => ({
      url: await presignGet(key, QUESTION_IMAGE_URL_TTL_SECONDS),
      width,
      height,
      alt,
      ...(option == null ? {} : { option }),
    })),
  );
}

/** A URL an editor shows a question picture (or what it was cut from) by. */
export function questionImageUrl(key: string): Promise<string> {
  return presignGet(key, QUESTION_IMAGE_URL_TTL_SECONDS);
}

/**
 * A question as a student's browser receives it: its pictures signed. Every
 * route that sends a question to a student passes it through here, after
 * `stripQuestionForExam` — the stored keys must never reach a client as the
 * pictures, because a key alone shows nothing.
 */
export async function withSignedImages<T extends Record<string, unknown>>(
  question: T,
): Promise<T & { images: QuestionImageDTO[] }> {
  return { ...question, images: await signedQuestionImages(question.images) };
}

/** Throwing variant, for use directly in a route guard. */
export function assertKeyOwnedBy(
  key: string,
  tenantId: string,
  userId: string,
  category: ObjectCategory,
): void {
  if (!isKeyOwnedBy(key, tenantId, userId, category)) {
    throw new Error('Object key does not belong to this user.');
  }
}
