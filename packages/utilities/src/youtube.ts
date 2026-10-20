/**
 * YouTube search for the students' in-app video library.
 *
 * A video link that names no single video — the sub-topic search publish
 * writes when a teacher chose none, or the search aimed at a student's mistake
 * — cannot play inside the product: YouTube refuses to be framed on its search
 * page. So the query is run here, against the Data API, and the library plays
 * the videos it returns in an embedded player. Only embeddable videos, under
 * SafeSearch strict: these are school students.
 *
 * Bounded like an AI call: one request, an 8-second timeout, no retry (a
 * student waiting on a video is better served by "try again" than by a
 * spinner), and a quota error is logged and answered with nothing. Nothing is
 * created at import — `fetch` runs only when a search does.
 */

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { env, logger } from '@cwy/config';
import { getRedis } from './redis';

const SEARCH_URL = 'https://www.googleapis.com/youtube/v3/search';
const TIMEOUT_MS = 8_000;
/** The library shows three to five. */
export const MAX_VIDEOS = 5;
const CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface YouTubeVideo {
  id: string;
  title: string;
  channel: string;
  thumbnailUrl: string | null;
}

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

/** The API returns titles HTML-escaped ("Euclid&#39;s Lemma"); the player shows text. */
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

/** A Data API search response as the library's videos; anything malformed is dropped. */
export function parseYouTubeSearch(json: unknown): YouTubeVideo[] {
  const parsed = searchResponse.safeParse(json);
  if (!parsed.success) return [];
  const videos: YouTubeVideo[] = [];
  for (const item of parsed.data.items) {
    const id = item.id?.videoId;
    if (!id || !/^[\w-]{11}$/.test(id) || videos.some((video) => video.id === id)) continue;
    const thumbs = item.snippet?.thumbnails ?? {};
    videos.push({
      id,
      title: decodeHtmlEntities(item.snippet?.title ?? '').trim() || 'Video',
      channel: decodeHtmlEntities(item.snippet?.channelTitle ?? '').trim(),
      thumbnailUrl: thumbs.medium?.url ?? thumbs.high?.url ?? thumbs.default?.url ?? null,
    });
    if (videos.length >= MAX_VIDEOS) break;
  }
  return videos;
}

/** Case and spacing are not meaning, so they are not separate cache entries. */
function cacheKey(query: string): string {
  const normalized = query.trim().replace(/\s+/g, ' ').toLowerCase();
  return `yt-search:v1:${createHash('sha256').update(normalized).digest('hex')}`;
}

async function fetchVideos(query: string): Promise<YouTubeVideo[]> {
  const params = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    videoEmbeddable: 'true',
    safeSearch: 'strict',
    relevanceLanguage: 'en',
    regionCode: 'IN',
    maxResults: String(MAX_VIDEOS),
    q: query,
    key: env.YOUTUBE_API_KEY!,
  });
  const response = await fetch(`${SEARCH_URL}?${params.toString()}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    // 403 is almost always the daily quota; it resets on Google's schedule, so
    // there is nothing to retry. The key never appears in the log.
    logger.warn('YouTube search failed', { status: response.status });
    return [];
  }
  return parseYouTubeSearch(await response.json());
}

/**
 * Up to five embeddable videos for `query`, or none.
 *
 * Cached by query for a week, and with no tenant in the key — the exception
 * the tenant-in-every-key rule allows for the same reason as the video hint:
 * the value is YouTube's public answer to a query string, with no student,
 * school or result in it, and every school asking about the same sub-topic is
 * what makes the cache worth having. An empty answer is not cached: a quota
 * miss today is not a verdict for tomorrow.
 */
export async function searchYouTubeVideos(query: string): Promise<YouTubeVideo[]> {
  if (!isYouTubeConfigured()) return [];
  const key = cacheKey(query);
  const redis = getRedis();
  try {
    const cached = await redis.get(key);
    if (cached) return JSON.parse(cached) as YouTubeVideo[];
  } catch (err) {
    logger.warn('Video cache read failed; searching', { err: (err as Error).message });
  }

  let videos: YouTubeVideo[];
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
