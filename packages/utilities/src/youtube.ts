import { createHash } from 'node:crypto';
import { z } from 'zod';
import { env, logger } from '@cwy/config';
import { QUESTION_VIDEOS, type VideoDTO } from '@cwy/config/contracts';
import { getRedis } from './redis';

const SEARCH_URL = 'https://www.googleapis.com/youtube/v3/search';
const VIDEOS_URL = 'https://www.googleapis.com/youtube/v3/videos';
const TIMEOUT_MS = 8_000;
const SEARCH_CANDIDATES = 25;
const RANKED_POOL = 15;
const MIN_SECONDS = 60;
const MAX_SECONDS = 30 * 60;
const CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;
const CONCURRENCY = 4;

export function isYouTubeConfigured(): boolean {
  return Boolean(env.YOUTUBE_API_KEY);
}

const searchResponse = z.object({
  items: z
    .array(
      z.object({
        id: z.object({ videoId: z.string().optional() }).optional(),
        snippet: z
          .object({
            title: z.string().default(''),
            channelTitle: z.string().default(''),
            publishedAt: z.string().optional(),
            liveBroadcastContent: z.string().optional(),
            thumbnails: z.record(z.string(), z.object({ url: z.string() }).optional()).optional(),
          })
          .optional(),
      }),
    )
    .default([]),
});

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const value =
        code[1] === 'x' || code[1] === 'X'
          ? parseInt(code.slice(2), 16)
          : parseInt(code.slice(1), 10);
      return Number.isFinite(value) ? String.fromCodePoint(value) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

export function parseYouTubeSearch(json: unknown, limit: number = QUESTION_VIDEOS.max): VideoDTO[] {
  const parsed = searchResponse.safeParse(json);
  if (!parsed.success) return [];
  const videos: VideoDTO[] = [];
  for (const item of parsed.data.items) {
    const id = item.id?.videoId;
    if (!id || !/^[\w-]{11}$/.test(id) || videos.some((video) => video.id === id)) continue;
    const live = item.snippet?.liveBroadcastContent;
    if (live && live !== 'none') continue;
    const thumbs = item.snippet?.thumbnails ?? {};
    const published = item.snippet?.publishedAt;
    videos.push({
      id,
      title: decodeHtmlEntities(item.snippet?.title ?? '').trim() || 'Video',
      channel: decodeHtmlEntities(item.snippet?.channelTitle ?? '').trim(),
      thumbnailUrl: thumbs.medium?.url ?? thumbs.high?.url ?? thumbs.default?.url ?? null,
      ...(published && Number.isFinite(Date.parse(published)) ? { publishedAt: published } : {}),
    });
    if (videos.length >= limit) break;
  }
  return videos;
}

export function parseIsoDuration(value: string | null | undefined): number | null {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(value ?? '');
  if (!match || value === 'P' || value === 'PT') return null;
  const [, d, h, m, s] = match;
  return (
    Number(d ?? 0) * 86_400 +
    Number(h ?? 0) * 3_600 +
    Number(m ?? 0) * 60 +
    Math.floor(Number(s ?? 0))
  );
}

const detailsResponse = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        contentDetails: z
          .object({
            duration: z.string().optional(),
            regionRestriction: z
              .object({
                allowed: z.array(z.string()).optional(),
                blocked: z.array(z.string()).optional(),
              })
              .optional(),
            contentRating: z.object({ ytRating: z.string().optional() }).optional(),
          })
          .optional(),
        status: z
          .object({
            embeddable: z.boolean().optional(),
            privacyStatus: z.string().optional(),
            uploadStatus: z.string().optional(),
          })
          .optional(),
        statistics: z.object({ viewCount: z.string().optional() }).optional(),
      }),
    )
    .default([]),
});

export interface VideoDetails {
  playable: boolean;
  durationSeconds: number | null;
  views?: number | null;
}

const REGION = 'IN';

export function parseYouTubeDetails(json: unknown): Map<string, VideoDetails> {
  const out = new Map<string, VideoDetails>();
  const parsed = detailsResponse.safeParse(json);
  if (!parsed.success) return out;
  for (const item of parsed.data.items) {
    const status = item.status ?? {};
    const region = item.contentDetails?.regionRestriction;
    const regionOk =
      !region?.blocked?.includes(REGION) && (!region?.allowed || region.allowed.includes(REGION));
    out.set(item.id, {
      playable:
        status.embeddable === true &&
        status.privacyStatus === 'public' &&
        (status.uploadStatus === undefined || status.uploadStatus === 'processed') &&
        item.contentDetails?.contentRating?.ytRating !== 'ytAgeRestricted' &&
        regionOk,
      durationSeconds: parseIsoDuration(item.contentDetails?.duration),
      views: viewCount(item.statistics?.viewCount),
    });
  }
  return out;
}

function viewCount(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const views = Number(value);
  return Number.isSafeInteger(views) ? views : null;
}

export function keepPlayable(
  candidates: readonly VideoDTO[],
  details: ReadonlyMap<string, VideoDetails>,
): VideoDTO[] {
  const fit: VideoDTO[] = [];
  const long: VideoDTO[] = [];
  for (const video of candidates) {
    const detail = details.get(video.id);
    if (!detail?.playable) continue;
    const seconds = detail.durationSeconds;
    if (seconds !== null && seconds < MIN_SECONDS) continue;
    const kept: VideoDTO = {
      ...video,
      durationSeconds: seconds,
      ...(detail.views != null ? { views: detail.views } : {}),
    };
    (seconds !== null && seconds > MAX_SECONDS ? long : fit).push(kept);
  }
  return fit.length >= QUESTION_VIDEOS.min ? fit : [...fit, ...long];
}

const publishedMs = (video: VideoDTO): number => {
  const ms = video.publishedAt ? Date.parse(video.publishedAt) : NaN;
  return Number.isFinite(ms) ? ms : -Infinity;
};
const viewsOf = (video: VideoDTO): number => video.views ?? -1;

export function pickVideos(
  videos: readonly VideoDTO[],
  count: number = QUESTION_VIDEOS.max,
): VideoDTO[] {
  const pool = videos.slice(0, RANKED_POOL);
  const known = pool.some((video) => video.views != null || video.publishedAt);
  if (!known) return pool.slice(0, count);

  const byViews = [...pool].sort((a, b) => viewsOf(b) - viewsOf(a));
  const byDate = [...pool].sort((a, b) => publishedMs(b) - publishedMs(a));
  const viewPlace = new Map(byViews.map((video, i) => [video.id, i]));
  const datePlace = new Map(byDate.map((video, i) => [video.id, i]));
  const counted = pool.map(viewsOf).filter((views) => views >= 0);
  const sorted = [...counted].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)]! : -1;

  const picked: VideoDTO[] = [];
  const take = (video: VideoDTO | undefined) => {
    if (video && picked.length < count && !picked.includes(video)) picked.push(video);
  };
  take(byViews[0]);
  take(byDate.find((video) => !picked.includes(video) && viewsOf(video) >= median));
  const balanced = [...pool].sort(
    (a, b) =>
      viewPlace.get(a.id)! + datePlace.get(a.id)! - (viewPlace.get(b.id)! + datePlace.get(b.id)!),
  );
  for (const video of balanced) take(video);
  return picked;
}

function cacheKey(query: string): string {
  const normalized = query.trim().replace(/\s+/g, ' ').toLowerCase();
  return `yt-search:v3:${createHash('sha256').update(normalized).digest('hex')}`;
}

async function refusalReason(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.json()) as { error?: { errors?: { reason?: string }[] } };
    return body.error?.errors?.[0]?.reason;
  } catch {
    return undefined;
  }
}

async function fetchDetails(ids: string[]): Promise<Map<string, VideoDetails> | null> {
  const params = new URLSearchParams({
    part: 'contentDetails,status,statistics',
    id: ids.join(','),
    maxResults: String(ids.length),
    key: env.YOUTUBE_API_KEY!,
  });
  const response = await fetch(`${VIDEOS_URL}?${params.toString()}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    logger.warn('YouTube video details failed', {
      status: response.status,
      reason: await refusalReason(response),
    });
    return null;
  }
  return parseYouTubeDetails(await response.json());
}

async function fetchVideos(query: string): Promise<VideoDTO[]> {
  const params = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    videoEmbeddable: 'true',
    videoSyndicated: 'true',
    safeSearch: 'strict',
    relevanceLanguage: 'en',
    regionCode: REGION,
    maxResults: String(SEARCH_CANDIDATES),
    q: query,
    key: env.YOUTUBE_API_KEY!,
  });
  const response = await fetch(`${SEARCH_URL}?${params.toString()}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    logger.warn('YouTube search failed', {
      status: response.status,
      reason: await refusalReason(response),
    });
    return [];
  }
  const candidates = parseYouTubeSearch(await response.json(), SEARCH_CANDIDATES);
  if (candidates.length === 0) return [];
  const details = await fetchDetails(candidates.map((video) => video.id)).catch(() => null);
  return pickVideos(details ? keepPlayable(candidates, details) : candidates);
}

export async function searchYouTubeVideos(query: string): Promise<VideoDTO[]> {
  if (!isYouTubeConfigured()) return [];
  const key = cacheKey(query);
  const redis = getRedis();
  try {
    const cached = await redis.get(key);
    if (cached) return JSON.parse(cached) as VideoDTO[];
  } catch (err) {
    logger.warn('Video cache read failed; searching', { err: (err as Error).message });
  }

  let videos: VideoDTO[];
  try {
    videos = await fetchVideos(query);
  } catch (err) {
    logger.warn('YouTube search unavailable', { err: (err as Error).name });
    return [];
  }
  if (videos.length > 0) {
    try {
      await redis.set(key, JSON.stringify(videos), 'EX', CACHE_TTL_SECONDS);
    } catch (err) {
      logger.warn('Video cache write failed', { err: (err as Error).message });
    }
  }
  return videos;
}

export interface QuestionVideoSearch {
  specific: string | null;
  general: string;
  broad: string | null;
}

export async function findQuestionVideos(
  questions: readonly QuestionVideoSearch[],
  options: {
    maxSearches: number;
    deadline?: number;
    search?: (query: string) => Promise<VideoDTO[]>;
  },
): Promise<{ videos: VideoDTO[][]; searches: number }> {
  const search = options.search ?? searchYouTubeVideos;
  if (!options.search && !isYouTubeConfigured()) {
    return { videos: questions.map(() => []), searches: 0 };
  }
  const found = new Map<string, VideoDTO[]>();
  let searches = 0;

  const run = async (queries: Array<string | null>) => {
    const fresh = [...new Set(queries.filter((q): q is string => Boolean(q)))].filter(
      (q) => !found.has(q),
    );
    for (let at = 0; at < fresh.length;) {
      const room = options.maxSearches - searches;
      if (room <= 0 || (options.deadline !== undefined && Date.now() >= options.deadline)) return;
      const batch = fresh.slice(at, at + Math.min(CONCURRENCY, room));
      at += batch.length;
      searches += batch.length;
      const results = await Promise.all(batch.map((q) => search(q).catch(() => [])));
      batch.forEach((q, i) => found.set(q, results[i] ?? []));
    }
  };

  const compose = (q: QuestionVideoSearch): VideoDTO[] => {
    const videos: VideoDTO[] = [];
    for (const query of [q.specific, q.general, q.broad]) {
      for (const video of (query && found.get(query)) || []) {
        if (videos.length >= QUESTION_VIDEOS.max) return videos;
        if (!videos.some((v) => v.id === video.id)) videos.push(video);
      }
    }
    return videos;
  };

  await run(questions.map((q) => q.general));
  await run(questions.map((q) => q.specific));
  await run(questions.filter((q) => compose(q).length < QUESTION_VIDEOS.min).map((q) => q.broad));
  return { videos: questions.map(compose), searches };
}
