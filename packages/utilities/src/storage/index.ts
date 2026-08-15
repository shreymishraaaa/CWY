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
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '@cwy/config';
import { UPLOAD_CONTENT_TYPES } from '@cwy/config/contracts';

export const S3_BUCKET = env.S3_BUCKET;
export const S3_ENV = env.S3_ENV;

let client: S3Client | null = null;

/** Lazy: constructing a client at import time would break the no-side-effects rule. */
export function s3(): S3Client {
  if (!client) {
    const config: S3ClientConfig = { region: env.AWS_REGION };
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

/** Presigned PUT URL for a direct, publicly readable browser upload. */
export async function presignPut(
  key: string,
  contentType: string,
  expiresIn: number = env.S3_PRESIGN_TTL_SECONDS,
): Promise<string> {
  return getSignedUrl(
    s3(),
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
      ContentType: contentType,
      ACL: 'public-read',
    }),
    { expiresIn },
  );
}

/** Presigned GET URL for a direct browser download. */
export async function presignGet(
  key: string,
  expiresIn: number = env.S3_PRESIGN_TTL_SECONDS,
): Promise<string> {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }), { expiresIn });
}

/** Fetch an object's bytes server-side. Used by the worker for scans and PDFs. */
export async function getObjectBytes(key: string): Promise<Buffer> {
  const response = await s3().send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }));
  if (!response.Body) throw new Error(`S3 object has no body: ${key}`);
  return Buffer.from(await response.Body.transformToByteArray());
}

/** Upload bytes server-side. */
export async function putObject(key: string, body: Buffer, contentType: string): Promise<void> {
  await s3().send(
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
      ACL: 'public-read',
    }),
  );
}

// ─────────────────────────── Object keys ───────────────────────────
//
// Keys are environment- and user-scoped, and the prefix check IS the ownership
// check. Anything that accepts a client-supplied key must run it through
// `assertKeyOwnedBy` before fetching.

export type UploadContentType = keyof typeof UPLOAD_CONTENT_TYPES;

function extensionFor(contentType: string): string {
  const ext = UPLOAD_CONTENT_TYPES[contentType as UploadContentType];
  if (!ext) throw new Error(`Unsupported content type: ${contentType}`);
  return ext;
}

/** `{environment}/scans/{userId}/{studentPaperId}/{questionId}/{uuid}.{ext}` */
export function scanKey({
  userId,
  studentPaperId,
  questionId,
  contentType,
}: {
  userId: string;
  studentPaperId: string;
  questionId: string;
  contentType: string;
}): string {
  return `${S3_ENV}/scans/${userId}/${studentPaperId}/${questionId}/${randomUUID()}.${extensionFor(contentType)}`;
}

/** `{environment}/doubts/{userId}/{uuid}.{ext}` */
export function doubtKey({
  userId,
  contentType,
}: {
  userId: string;
  contentType: string;
}): string {
  return `${S3_ENV}/doubts/${userId}/${randomUUID()}.${extensionFor(contentType)}`;
}

/** `{environment}/papers/{teacherId}/{uuid}.pdf` — teacher question-paper uploads. */
export function paperKey({ teacherId }: { teacherId: string }): string {
  return `${S3_ENV}/papers/${teacherId}/${randomUUID()}.pdf`;
}

/**
 * True when `key` sits under a prefix owned by `userId`.
 *
 * Rejects traversal and absolute-ish keys outright rather than trying to
 * normalize them — a key containing `..` has no legitimate use here.
 */
export function isKeyOwnedBy(key: string, userId: string, prefix: 'scans' | 'doubts' | 'papers'): boolean {
  if (!key || key.includes('..') || key.startsWith('/')) return false;
  return key.startsWith(`${S3_ENV}/${prefix}/${userId}/`);
}

/** Throwing variant, for use directly in a route guard. */
export function assertKeyOwnedBy(
  key: string,
  userId: string,
  prefix: 'scans' | 'doubts' | 'papers',
): void {
  if (!isKeyOwnedBy(key, userId, prefix)) {
    throw new Error('Object key does not belong to this user.');
  }
}
