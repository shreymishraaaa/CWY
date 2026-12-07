import { Router } from 'express';
import { istDayKey } from '@cwy/config';
import { videoSearchQuery } from '@cwy/config/contracts';
import type { VideoSearchResultDTO } from '@cwy/config/contracts';
import { consumeDailyQuota, isYouTubeConfigured, searchYouTubeVideos } from '@cwy/utilities';
import { requireAuth, requireTenantContext, requireVerified } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { fail, ok } from '../lib/envelope';

export const videosRouter: Router = Router();

const VIDEO_SEARCH_DAILY_LIMIT = 40;

videosRouter.use(requireAuth, requireTenantContext);

videosRouter.get(
  '/search',
  requireVerified,
  rateLimit({ windowMs: 60_000, max: 30, label: 'video-search', keyBy: 'user' }),
  asyncHandler(async (req, res) => {
    const parsed = videoSearchQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, 'Say what the videos should be about.');
    const configured = isYouTubeConfigured();
    if (configured) {
      const withinQuota = await consumeDailyQuota({
        scope: 'video-search',
        userId: req.user!.id,
        dayKey: istDayKey(),
        max: VIDEO_SEARCH_DAILY_LIMIT,
      });
      if (!withinQuota) {
        return fail(res, 429, "You've watched a lot of videos today. More tomorrow.");
      }
    }
    const videos = configured ? await searchYouTubeVideos(parsed.data.q) : [];
    ok(res, { videos, configured } satisfies VideoSearchResultDTO);
  }),
);
