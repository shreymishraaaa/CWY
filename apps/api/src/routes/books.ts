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

/**
 * Class books — PDFs a school gives one classroom, read by that class's students.
 *
 * Two routers, because there are two audiences and neither may borrow the
 * other's guard:
 *
 *   - `classBooksRouter`, under `/tenant-admin`: the principal (a school admin)
 *     uploads, lists and removes, and so does CWY support through the audited
 *     support flow — `manage:classrooms`, which a teacher does not hold. It is
 *     part of the school console, so it is the one other place
 *     `requireTenantContextOrSupport` runs, and it runs PER ROUTE: mounted
 *     beside `tenantAdminRouter` at the same prefix, a `router.use` here would
 *     run the guard (and its support audit) for every `/tenant-admin` request.
 *   - `studentBooksRouter`, under `/me/books`: a student reads the books of the
 *     classes they are enrolled in now, with an ordinary membership.
 *
 * The bytes never touch Express (presigned, straight to S3). The API picks the key —
 * `{env}/tenants/{tenantId}/books/{classroomId}/{uuid}.pdf` — and registering
 * re-checks that prefix against the classroom in the path, so the prefix check
 * IS the ownership check: a key from another class, another school or another
 * category is refused before a row exists. Reading is a short-lived presigned
 * GET handed out only after the enrolment is re-read with the tenant.
 *
 * Audit rows are `TENANT_UPDATED` with an `event` in the metadata: the audit
 * enum is a Postgres type, and a book of its own needs a migration.
 */
export const classBooksRouter: Router = Router();
export const studentBooksRouter: Router = Router();

/** The guards every console route carries, in order. */
const consoleGuards = [
  requireAuth,
  requireTenantContextOrSupport,
  requireCapability('manage:classrooms'),
] as const;

/** How long a book link lasts. Long enough to open, short enough not to share. */
const BOOK_URL_TTL_SECONDS = 5 * 60;

const UPLOADS_DOWN = 'Uploads are not available right now. Please try again later.';
const READS_DOWN = 'Books cannot be opened right now. Please try again later.';

/** A live classroom of THIS school, or null. The tenant is part of the lookup. */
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

// ── The school console ──────────────────────────────────────────────────────

/** POST /api/v1/tenant-admin/classrooms/:classroomId/books/presign */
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

/** POST /api/v1/tenant-admin/classrooms/:classroomId/books — register an uploaded PDF. */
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

    // The prefix IS the ownership check: this school, this class, a book.
    if (!isKeyOwnedBy(parsed.data.s3Key, tenantId, classroom.id, 'books')) {
      return fail(res, 403, 'That upload does not belong to this class.');
    }

    // The size the client declared is a claim; the stored object is the fact.
    // An oversized one is deleted rather than left on the bucket unrecorded.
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
      // A double-click: the key is unique, so the second register is refused
      // rather than listing the same book twice.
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

/** GET /api/v1/tenant-admin/classrooms/:classroomId/books */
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

/** GET /api/v1/tenant-admin/books/:bookId/url — the console's own preview link. */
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

/**
 * DELETE /api/v1/tenant-admin/books/:bookId
 *
 * The row is kept with `removedAt` — the audit trail names it — and the object
 * is deleted best-effort: a failed S3 delete leaves an unreachable file, never
 * a book still on a student's shelf.
 */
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

    // Conditional on still being live, so two removals record one.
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

// ── The student's shelf ─────────────────────────────────────────────────────

studentBooksRouter.use(requireAuth, requireTenantContext, requireCapability('read:own-data'));

/**
 * The classes the caller sits in NOW: enrolled, not left, in a live classroom
 * of this workspace. The one definition both student routes read through.
 */
function enrolledIn(req: Request) {
  return {
    archivedAt: null,
    tenantId: req.tenant!.id,
    enrollments: {
      some: { tenantId: req.tenant!.id, membershipId: req.membership!.id, leftAt: null },
    },
  };
}

/** GET /api/v1/me/books */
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

/**
 * GET /api/v1/me/books/:bookId/url — a short-lived link to read one book.
 *
 * "Not found" for a book in a class the caller is not in, exactly as for one
 * that does not exist: which books another class has is not theirs to learn.
 */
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
