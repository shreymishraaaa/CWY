import { Router } from 'express';
import { logger } from '@cwy/config';
import {
  HANDWRITING_READERS,
  MAX_IMAGE_BYTES,
  handwritingPresignBody,
  handwritingReadBody,
  type HandwritingReaderDTO,
  type HandwritingReadingDTO,
} from '@cwy/config/contracts';
import { findFirstPartyTenant } from '@cwy/core';
import {
  OpenRouterNotConfigured,
  OpenRouterQuotaExhausted,
  OpenRouterRefused,
  handwritingModel,
  mimeForKey,
  readHandwriting,
} from '@cwy/core/ai';
import {
  ObjectTooLargeError,
  deleteObject,
  getObjectBytes,
  handwritingKey,
  isKeyOwnedBy,
  presignPut,
} from '@cwy/utilities';
import { requireAuth, requirePlatformRole, requireVerified } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { fail, ok } from '../lib/envelope';

/**
 * The handwriting reader — `domain.com/admin/handwriting`, the super admin's
 * alone. A picture goes up, and AI reads out the handwriting in it: by default
 * the model that reads students' answer scans in an exam, or the reader's own
 * lighter one (`HANDWRITING_READERS`).
 *
 * Uploads are presigned like every other (rule 7): the key is chosen here,
 * under the operator's own prefix in the first-party workspace, and `/read`
 * accepts only a key under that prefix. The picture is deleted once it has
 * been read — it may be a student's work, and nothing here keeps a reading.
 */
export const platformHandwritingRouter: Router = Router();

platformHandwritingRouter.use(requireAuth, requirePlatformRole('PLATFORM_SUPER_ADMIN'));

/** The first-party workspace's id — CWY's own uploads are held there. */
async function firstPartyTenantId(): Promise<string | null> {
  const tenant = await findFirstPartyTenant();
  if (!tenant) logger.error('handwriting: the first-party tenant is missing');
  return tenant?.id ?? null;
}

/** GET /api/v1/platform/handwriting/readers — the readers to choose from, each with its model. */
platformHandwritingRouter.get('/readers', (_req, res) => {
  ok(
    res,
    HANDWRITING_READERS.map((reader): HandwritingReaderDTO => ({
      reader,
      model: handwritingModel(reader),
    })),
  );
});

/** POST /api/v1/platform/handwriting/presign — a PUT URL for one picture. */
platformHandwritingRouter.post(
  '/presign',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 30, label: 'handwriting-presign', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = handwritingPresignBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(
        res,
        400,
        `A JPEG, PNG, WEBP or HEIC picture up to ${Math.floor(MAX_IMAGE_BYTES / 1024 / 1024)} MB is required.`,
      );
    }
    const tenantId = await firstPartyTenantId();
    if (!tenantId) return fail(res, 500, 'Internal server error.');

    const s3Key = handwritingKey({
      tenantId,
      operatorId: req.user!.id,
      contentType: parsed.data.contentType,
    });
    try {
      const uploadUrl = await presignPut(s3Key, parsed.data.contentType, {
        contentLength: parsed.data.sizeBytes,
      });
      ok(res, { uploadUrl, s3Key });
    } catch (err) {
      logger.error('handwriting: presign failed', {
        err: err instanceof Error ? err.message : String(err),
      });
      fail(res, 503, 'Uploads are not available right now. Please try again shortly.');
    }
  }),
);

function isMissingObject(err: unknown): boolean {
  const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  return status === 404 || (err as Error).name === 'NoSuchKey';
}

/** POST /api/v1/platform/handwriting/read — the handwriting in an uploaded picture. */
platformHandwritingRouter.post(
  '/read',
  requireVerified,
  // Each read is a paid model call.
  rateLimit({ windowMs: 60_000, max: 20, label: 'handwriting-read', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = handwritingReadBody.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Upload a picture first.');
    const { s3Key, reader } = parsed.data;

    const tenantId = await firstPartyTenantId();
    if (!tenantId) return fail(res, 500, 'Internal server error.');
    // The prefix is the ownership check: a key that is not this operator's
    // own upload is never fetched, whoever's it is.
    if (!isKeyOwnedBy(s3Key, tenantId, req.user!.id, 'handwriting')) {
      return fail(res, 404, 'That picture was not found. Please upload it again.');
    }
    const mimeType = mimeForKey(s3Key);
    if (!mimeType) return fail(res, 415, 'Use a JPEG, PNG, WEBP or HEIC picture.');

    const started = Date.now();
    try {
      let data: Buffer;
      try {
        data = await getObjectBytes(s3Key, MAX_IMAGE_BYTES);
      } catch (err) {
        if (err instanceof ObjectTooLargeError) {
          return fail(
            res,
            413,
            `That picture is too large — keep it under ${Math.floor(MAX_IMAGE_BYTES / 1024 / 1024)} MB.`,
          );
        }
        if (isMissingObject(err)) {
          return fail(res, 404, 'That picture was not found. Please upload it again.');
        }
        throw err;
      }

      const reading = await readHandwriting({ image: { data, mimeType }, reader });
      const body: HandwritingReadingDTO = { ...reading, durationMs: Date.now() - started };
      ok(res, body);
    } catch (err) {
      if (err instanceof OpenRouterNotConfigured) {
        // Also a key OpenRouter rejected (`OpenRouterKeyRejected`), whose own
        // log line says which. This reader is the super admin's, so it names
        // the setting to fix.
        logger.error('Handwriting read failed: no working OPENROUTER_API_KEY', { err: err.name });
        return fail(
          res,
          503,
          'The handwriting reader cannot use AI: OPENROUTER_API_KEY is missing or was rejected.',
        );
      }
      if (err instanceof OpenRouterQuotaExhausted) {
        return fail(res, 503, 'The AI credit or key budget is spent. Check OpenRouter billing.');
      }
      if (err instanceof OpenRouterRefused) {
        return fail(res, 422, 'The model would not read this picture.');
      }
      logger.error('Handwriting read failed', {
        err: err instanceof Error ? err.message : String(err),
      });
      res.setHeader('Retry-After', '15');
      return fail(res, 502, 'The reader is unavailable right now. Please try again shortly.');
    } finally {
      // Read or not, the picture has done its job; a retry uploads it again.
      await deleteObject(s3Key).catch((err: unknown) =>
        logger.warn('handwriting: could not delete a read picture', {
          s3Key,
          err: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }),
);
