import { Router } from 'express';
import { z } from 'zod';
import { getGardenState, waterGarden } from '@cwy/core';
import { requireAuth, requireTenantContext } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { fail, ok } from '../lib/envelope';

/**
 * Daily Garden — the streak and daily "watering" XP loop.
 *
 * The rules now live in `@cwy/core/garden`, where they are unit tested. This
 * router is only transport: authenticate, validate, delegate.
 */
export const gardenRouter: Router = Router();
gardenRouter.use(requireAuth, requireTenantContext);

const waterSchema = z.object({ xp: z.number().int().min(0).max(1000) });

/** GET /api/v1/garden */
gardenRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    ok(res, await getGardenState(req.tenant!.id, req.user!.id));
  }),
);

/** POST /api/v1/garden/water — record a completed set. */
gardenRouter.post(
  '/water',
  rateLimit({ windowMs: 60_000, max: 30, label: 'garden', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = waterSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid watering payload.');
    ok(res, await waterGarden(req.tenant!.id, req.user!.id, parsed.data.xp));
  }),
);
