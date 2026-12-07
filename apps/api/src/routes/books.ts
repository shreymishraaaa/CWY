import { Router, type Request, type Response } from 'express';
import { prisma } from '@cwy/db';
import { logger } from '@cwy/config';
import {
  MAX_BOOK_BYTES,
  PDF_CONTENT_TYPE,
  classBookPresignBody,
  classBookRegisterBody,
} from '@cwy/config/contracts';
import type { ClassBookDTO, StudentBookDTO } from '@cwy/config/contracts';
import { writeAudit } from '@cwy/core';
import {
  bookKey,
  deleteObject,
  getObjectSize,
  isKeyOwnedBy,
  presignGet,
  presignPut,
} from '@cwy/utilities';
import {
  requireAuth,
  requireCapability,
  requireTenantContext,
  requireTenantContextOrSupport,
} from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { param } from '../lib/params';
import { fail, ok } from '../lib/envelope';

export const classBooksRouter: Router = Router();
export const studentBooksRouter: Router = Router();

const consoleGuards = [
  requireAuth,
  requireTenantContextOrSupport,
  requireCapability('manage:classrooms'),
] as const;

const BOOK_URL_TTL_SECONDS = 5 * 60;

const UPLOADS_DOWN = 'Uploads are not available right now. Please try again later.';
const READS_DOWN = 'Books cannot be opened right now. Please try again later.';

function loadClassroom(req: Request) {
  return prisma.classroom.findFirst({
    where: { id: param(req, 'classroomId'), tenantId: req.tenant!.id, archivedAt: null },
    select: { id: true, name: true },
  });
}

const BOOK_SELECT = {
  id: true,
  classroomId: true,
  title: true,
  fileName: true,
  sizeBytes: true,
  createdAt: true,
  uploadedBy: { select: { user: { select: { name: true } } } },
} as const;

function toDTO(row: {
  id: string;
  classroomId: string;
  title: string;
  fileName: string;
  sizeBytes: number;
  createdAt: Date;
  uploadedBy: { user: { name: string } } | null;
}): ClassBookDTO {
  return {
    id: row.id,
    classroomId: row.classroomId,
    title: row.title,
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    uploadedBy: row.uploadedBy?.user.name ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

async function sendPresignedGet(res: Response, s3Key: string, logLabel: string): Promise<void> {
  try {
    const url = await presignGet(s3Key, BOOK_URL_TTL_SECONDS);
    ok(res, { url, expiresInSeconds: BOOK_URL_TTL_SECONDS });
  } catch (err) {
    logger.error(`${logLabel}: presign GET failed`, {
      err: err instanceof Error ? err.message : String(err),
    });
    fail(res, 503, READS_DOWN);
  }
}

classBooksRouter.post(
  '/classrooms/:classroomId/books/presign',
  ...consoleGuards,
  rateLimit({ windowMs: 60_000, max: 20, label: 'class-book-presign', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = classBookPresignBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, `Choose a PDF up to ${Math.floor(MAX_BOOK_BYTES / 1024 / 1024)} MB.`);
    }
    const classroom = await loadClassroom(req);
    if (!classroom) return fail(res, 404, 'Not found');

    const s3Key = bookKey({ tenantId: req.tenant!.id, classroomId: classroom.id });
    try {
      const uploadUrl = await presignPut(s3Key, PDF_CONTENT_TYPE, {
        contentLength: parsed.data.sizeBytes,
      });
      ok(res, { uploadUrl, s3Key });
    } catch (err) {
      logger.error('class-books: presign failed', {
        err: err instanceof Error ? err.message : String(err),
      });
      fail(res, 503, UPLOADS_DOWN);
    }
  }),
);

classBooksRouter.post(
  '/classrooms/:classroomId/books',
  ...consoleGuards,
  rateLimit({ windowMs: 60_000, max: 20, label: 'class-book-register', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = classBookRegisterBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid book details.');
    }
    const tenantId = req.tenant!.id;
    const classroom = await loadClassroom(req);
    if (!classroom) return fail(res, 404, 'Not found');

    if (!isKeyOwnedBy(parsed.data.s3Key, tenantId, classroom.id, 'books')) {
      return fail(res, 403, 'That upload does not belong to this class.');
    }

    let sizeBytes: number | null;
    try {
      sizeBytes = await getObjectSize(parsed.data.s3Key);
    } catch (err) {
      logger.error('class-books: size check failed', {
        err: err instanceof Error ? err.message : String(err),
      });
      return fail(res, 503, UPLOADS_DOWN);
    }
    if (sizeBytes === null) return fail(res, 400, 'The upload did not finish. Please try again.');
    if (sizeBytes > MAX_BOOK_BYTES) {
      await deleteObject(parsed.data.s3Key).catch(() => undefined);
      return fail(res, 413, `Choose a PDF up to ${Math.floor(MAX_BOOK_BYTES / 1024 / 1024)} MB.`);
    }

    let row;
    try {
      row = await prisma.classBook.create({
        data: {
          tenantId,
          classroomId: classroom.id,
          title: parsed.data.title,
          fileName: parsed.data.fileName,
          s3Key: parsed.data.s3Key,
          sizeBytes,
          uploadedByMembershipId: req.membership?.id ?? null,
        },
        select: BOOK_SELECT,
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        return fail(res, 409, 'That book is already on this class’s shelf.');
      }
      throw err;
    }

    await writeAudit({
      action: 'TENANT_UPDATED',
      tenantId,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership?.id ?? null,
      targetResourceId: row.id,
      metadata: {
        event: 'CLASS_BOOK_ADDED',
        classroomId: classroom.id,
        classroom: classroom.name,
        title: row.title,
      },
    });

    ok(res, toDTO(row), 201);
  }),
);

classBooksRouter.get(
  '/classrooms/:classroomId/books',
  ...consoleGuards,
  asyncHandler(async (req, res) => {
    const classroom = await loadClassroom(req);
    if (!classroom) return fail(res, 404, 'Not found');

    const rows = await prisma.classBook.findMany({
      where: { tenantId: req.tenant!.id, classroomId: classroom.id, removedAt: null },
      orderBy: { createdAt: 'desc' },
      select: BOOK_SELECT,
    });
    ok(res, rows.map(toDTO));
  }),
);

classBooksRouter.get(
  '/books/:bookId/url',
  ...consoleGuards,
  rateLimit({ windowMs: 60_000, max: 60, label: 'class-book-url', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const book = await prisma.classBook.findFirst({
      where: { id: param(req, 'bookId'), tenantId: req.tenant!.id, removedAt: null },
      select: { s3Key: true },
    });
    if (!book) return fail(res, 404, 'Not found');
    await sendPresignedGet(res, book.s3Key, 'class-books');
  }),
);

classBooksRouter.delete(
  '/books/:bookId',
  ...consoleGuards,
  asyncHandler(async (req, res) => {
    const tenantId = req.tenant!.id;
    const book = await prisma.classBook.findFirst({
      where: { id: param(req, 'bookId'), tenantId, removedAt: null },
      select: { id: true, title: true, s3Key: true, classroomId: true },
    });
    if (!book) return fail(res, 404, 'Not found');

    const removed = await prisma.classBook.updateMany({
      where: { id: book.id, tenantId, removedAt: null },
      data: { removedAt: new Date() },
    });
    if (removed.count === 0) return ok(res, { removed: true });

    try {
      await deleteObject(book.s3Key);
    } catch (err) {
      logger.warn('class-books: S3 delete failed; the row is removed', {
        bookId: book.id,
        err: err instanceof Error ? err.message : String(err),
      });
    }

    await writeAudit({
      action: 'TENANT_UPDATED',
      tenantId,
      actorUserId: req.user!.id,
      actorMembershipId: req.membership?.id ?? null,
      targetResourceId: book.id,
      metadata: { event: 'CLASS_BOOK_REMOVED', classroomId: book.classroomId, title: book.title },
    });

    ok(res, { removed: true });
  }),
);

studentBooksRouter.use(requireAuth, requireTenantContext, requireCapability('read:own-data'));

function enrolledIn(req: Request) {
  return {
    archivedAt: null,
    tenantId: req.tenant!.id,
    enrollments: {
      some: { tenantId: req.tenant!.id, membershipId: req.membership!.id, leftAt: null },
    },
  };
}

studentBooksRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const rows = await prisma.classBook.findMany({
      where: { tenantId: req.tenant!.id, removedAt: null, classroom: enrolledIn(req) },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        fileName: true,
        sizeBytes: true,
        createdAt: true,
        classroom: { select: { id: true, name: true } },
      },
    });
    const books: StudentBookDTO[] = rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    }));
    ok(res, books);
  }),
);

studentBooksRouter.get(
  '/:bookId/url',
  rateLimit({ windowMs: 60_000, max: 60, label: 'student-book-url', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const book = await prisma.classBook.findFirst({
      where: {
        id: param(req, 'bookId'),
        tenantId: req.tenant!.id,
        removedAt: null,
        classroom: enrolledIn(req),
      },
      select: { s3Key: true },
    });
    if (!book) return fail(res, 404, 'Not found');
    await sendPresignedGet(res, book.s3Key, 'student-books');
  }),
);
