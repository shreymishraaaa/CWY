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

export function s3(): S3Client {
  if (!client) {
    const config: S3ClientConfig = {
      region: env.AWS_REGION,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    };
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

function attachmentDisposition(name: string): string {
  const ascii = name
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_')
    .slice(0, 150);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name.slice(0, 150))}`;
}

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

export async function getObjectBytes(key: string, maxBytes: number): Promise<Buffer> {
  const response = await s3().send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }));
  if (!response.Body) throw new Error(`S3 object has no body: ${key}`);
  const size = response.ContentLength;
  if (size === undefined || size > maxBytes) {
    (response.Body as { destroy?: () => void }).destroy?.();
    throw new ObjectTooLargeError(key, size ?? Number.NaN, maxBytes);
  }
  return Buffer.from(await response.Body.transformToByteArray());
}

export async function deleteObject(key: string): Promise<void> {
  await s3().send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: key }));
}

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

export type UploadContentType = keyof typeof UPLOAD_CONTENT_TYPES;

function extensionFor(contentType: string): string {
  const ext = UPLOAD_CONTENT_TYPES[contentType as UploadContentType];
  if (!ext) throw new Error(`Unsupported content type: ${contentType}`);
  return ext;
}

export type ObjectCategory =
  'scans' | 'doubts' | 'papers' | 'past-papers' | 'books' | 'question-images' | 'handwriting';

function categoryPrefix(tenantId: string, category: ObjectCategory): string {
  return `${S3_ENV}/tenants/${tenantId}/${category}/`;
}

function ownerPrefix(tenantId: string, category: ObjectCategory, userId: string): string {
  return `${categoryPrefix(tenantId, category)}${userId}/`;
}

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
  page?: number;
}): string {
  const series = page ? `page-${String(page).padStart(2, '0')}-` : '';
  const name = `${series}${randomUUID()}.${extensionFor(contentType)}`;
  return `${ownerPrefix(tenantId, 'scans', userId)}${studentPaperId}/${questionId}/${name}`;
}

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

export function paperKey({ tenantId, teacherId }: { tenantId: string; teacherId: string }): string {
  return `${ownerPrefix(tenantId, 'papers', teacherId)}${randomUUID()}.pdf`;
}

export function pastPaperKey({
  tenantId,
  operatorId,
}: {
  tenantId: string;
  operatorId: string;
}): string {
  return `${ownerPrefix(tenantId, 'past-papers', operatorId)}${randomUUID()}.pdf`;
}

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

export function bookKey({
  tenantId,
  classroomId,
}: {
  tenantId: string;
  classroomId: string;
}): string {
  return `${ownerPrefix(tenantId, 'books', classroomId)}${randomUUID()}.pdf`;
}

export function isKeyOwnedBy(
  key: string,
  tenantId: string,
  userId: string,
  category: ObjectCategory,
): boolean {
  if (!key || key.includes('..') || key.startsWith('/')) return false;
  return key.startsWith(ownerPrefix(tenantId, category, userId));
}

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

export function isQuestionImageKeyOf(key: string, tenantId: string): boolean {
  if (!key || key.includes('..') || key.startsWith('/')) return false;
  return key.startsWith(categoryPrefix(tenantId, 'question-images'));
}

const QUESTION_IMAGE_URL_TTL_SECONDS = 4 * 60 * 60;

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

export function questionImageUrl(key: string): Promise<string> {
  return presignGet(key, QUESTION_IMAGE_URL_TTL_SECONDS);
}

export async function withSignedImages<T extends Record<string, unknown>>(
  question: T,
): Promise<T & { images: QuestionImageDTO[] }> {
  return { ...question, images: await signedQuestionImages(question.images) };
}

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
