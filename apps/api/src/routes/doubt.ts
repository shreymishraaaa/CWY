import crypto from 'node:crypto';
import { Router } from 'express';
import { logger, type Board, type Grade } from '@cwy/config';
import { MAX_IMAGE_BYTES, doubtBody } from '@cwy/config/contracts';
import {
  OpenRouterNotConfigured,
  OpenRouterQuotaExhausted,
  mimeForKey,
  solvePhotoDoubt,
  solveTypedDoubt,
  type DoubtResponse,
} from '@cwy/core/ai';
import {
  claimInFlight,
  getCachedResult,
  getObjectBytes,
  isKeyOwnedBy,
  ObjectTooLargeError,
  releaseInFlight,
  setCachedResult,
} from '@cwy/utilities';
import { requireAuth, requireVerified, requireTenantContext } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { fail, ok } from '../lib/envelope';

export const doubtRouter: Router = Router();
doubtRouter.use(requireAuth, requireTenantContext);

function dedupeKey(
  tenantId: string,
  userId: string,
  board: Board,
  grade: Grade,
  s3Key: string | undefined,
  text: string | undefined,
): string {
  const normalized = (text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const hash = crypto
    .createHash('sha256')
    .update(`${tenantId}|${userId}|${board}|${grade}|${s3Key ?? ''}|${normalized}`)
    .digest('hex');
  return `doubt:${hash}`;
}

doubtRouter.post(
  '/',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 20, label: 'doubt', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = doubtBody.safeParse(req.body);
    if (!parsed.success) {
      return fail(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
    }
    const { s3Key, text } = parsed.data;

    if (s3Key && !isKeyOwnedBy(s3Key, req.tenant!.id, req.user!.id, 'doubts')) {
      return fail(res, 403, 'Upload does not belong to you.');
    }

    const { board, grade } = req.membership!;
    if (!board || !grade) {
      return fail(res, 400, 'Finish onboarding to set your board and grade first.');
    }

    const key = dedupeKey(req.tenant!.id, req.user!.id, board, grade, s3Key, text);
    const cached = await getCachedResult<DoubtResponse>(key);
    if (cached) return ok(res, cached);

    const claimed = await claimInFlight(`${key}:lock`);
    if (!claimed) {
      return fail(res, 409, 'This doubt is already being solved — please retry in a few seconds.');
    }

    try {
      let result: DoubtResponse;

      if (s3Key) {
        const mimeType = mimeForKey(s3Key);
        if (!mimeType) {
          return ok(res, {
            problemText: '',
            steps: [],
            finalAnswer:
              "That photo format isn't supported yet — please retake it as JPEG or PNG, or type the question instead.",
            confidence: 0,
            manualReview: true,
          });
        }
        let data: Buffer;
        try {
          data = await getObjectBytes(s3Key, MAX_IMAGE_BYTES);
        } catch (err) {
          if (!(err instanceof ObjectTooLargeError)) throw err;
          await releaseInFlight(`${key}:lock`);
          return fail(
            res,
            413,
            `That photo is too large — please keep it under ${Math.floor(MAX_IMAGE_BYTES / 1024 / 1024)} MB.`,
          );
        }
        result = await solvePhotoDoubt({ image: { data, mimeType }, board, grade });
      } else {
        result = await solveTypedDoubt({ problemText: text ?? '', board, grade });
      }

      await setCachedResult(key, result);
      ok(res, result);
    } catch (err) {
      await releaseInFlight(`${key}:lock`);

      if (err instanceof OpenRouterNotConfigured) {
        logger.error('Doubt requested but OPENROUTER_API_KEY is not configured');
        return fail(res, 503, 'Doubt solving is temporarily unavailable.');
      }
      if (err instanceof OpenRouterQuotaExhausted) {
        logger.error('Doubt solve hit the OpenRouter credit or quota limit');
        return fail(res, 503, 'Doubt solving is temporarily unavailable.');
      }

      logger.error('Doubt solve failed', { err: (err as Error).message });
      res.setHeader('Retry-After', '15');
      return fail(res, 502, 'The solver is unavailable right now. Please try again shortly.');
    } finally {
      await releaseInFlight(`${key}:lock`);
    }
  }),
);
