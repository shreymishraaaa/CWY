import { Router } from 'express';
import { istDayKey } from '@cwy/config';
import { videoSearchQuery } from '@cwy/config/contracts';
import type { VideoSearchResultDTO } from '@cwy/config/contracts';
import { consumeDailyQuota, isYouTubeConfigured, searchYouTubeVideos } from '@cwy/utilities';
import { requireAuth, requireTenantContext, requireVerified } from '../middleware/tenant';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { fail, ok } from '../lib/envelope';

/**
 * The in-app video library.
 *
 * Every "watch a video" in the student app — the exam's third rung, a task
 * card's video face, a practice answer, a sub-topic's resources — names
 * either one video (played as it is) or a YouTube SEARCH, which cannot be
 * framed. This turns a search into three to five embeddable videos the
 * library plays in place, so a student never leaves the product to watch.
 *
 * The query is a candidate, not authority: it is clamped by the contract and
 * runs under SafeSearch strict, and it reads nothing of the caller's data.
 * Signed in and inside a workspace, because every miss spends shared YouTube
 * quota; rate-limited per person for the same reason.
 */
export const videosRouter: Router = Router();

/**
 * Searches per person per IST day. A search that misses the cache costs 100 of
 * the project's 10,000 daily YouTube units, and the per-minute limit alone let
 * one account spend the whole day's quota — every school's videos — in a few
 * minutes of distinct queries. This bounds any one account to a fraction of it.
 */
const VIDEO_SEARCH_DAILY_LIMIT = 40;

videosRouter.use(requireAuth, requireTenantContext);

/** GET /api/v1/videos/search?q= */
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
