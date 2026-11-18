/**
 * YouTube search — the videos a question carries, and the student's library.
 *
 * Two callers, one search. An upload finds two to five videos for every
 * question while the paper is read (`findQuestionVideos`), and they are
 * stored on the question, so a sitting spends no quota at all. A video link
 * that names no single video — the sub-topic search on a question nobody
 * found videos for, or the search aimed at a student's mistake — is run here
 * at watch time, because YouTube refuses to be framed on its search page.
 *
 * Every search is two Data API calls: `search.list` (100 units) for ten
 * candidates under SafeSearch strict, then `videos.list` (1 unit) for what a
 * search cannot say — whether the video is public, embeddable, playable in
 * India and not age-restricted, and how long it is. A student who taps a video
 * that turns out not to play is worse served than one shown four that do.
 *
 * Bounded like an AI call: an 8-second timeout per request, no retry (a quota
 * error resets on Google's schedule, not ours), and a failure is logged and
 * answered with nothing. Nothing is created at import — `fetch` runs only
 * when a search does.
 */

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { env, logger } from '@cwy/config';
import { QUESTION_VIDEOS, type VideoDTO } from '@cwy/config/contracts';
import { getRedis } from './redis';

const SEARCH_URL = 'https://www.googleapis.com/youtube/v3/search';
const VIDEOS_URL = 'https://www.googleapis.com/youtube/v3/videos';
const TIMEOUT_MS = 8_000;
/** One search asks for ten: they cost the same 100 units as five, and the details check drops some. */
const SEARCH_CANDIDATES = 10;
/** Under a minute is a Short — vertical, and too quick to teach anything. */
const MIN_SECONDS = 60;
/** Over this is a full lecture, not help in the middle of a paper; kept only to make up two. */
const MAX_SECONDS = 30 * 60;
const CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;
/** Searches in flight at once while a paper's videos are found. */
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

/**
 * A Data API search response as videos, at most `limit`; anything malformed
 * is dropped, and so is a live or upcoming broadcast, which has nothing to
 * play yet or will have nothing once it ends.
 */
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
    videos.push({
      id,
      title: decodeHtmlEntities(item.snippet?.title ?? '').trim() || 'Video',
      channel: decodeHtmlEntities(item.snippet?.channelTitle ?? '').trim(),
      thumbnailUrl: thumbs.medium?.url ?? thumbs.high?.url ?? thumbs.default?.url ?? null,
    });
    if (videos.length >= limit) break;
  }
  return videos;
}

/** An ISO 8601 duration ("PT1H2M3S", "P1DT5M") in seconds; null when it is not one. */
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
      }),
    )
    .default([]),
});

export interface VideoDetails {
  /** Plays in an embedded player, for a student in India, without signing in. */
  playable: boolean;
  durationSeconds: number | null;
}

/** Where the students are; a video blocked here does not play for any of them. */
const REGION = 'IN';

/** A `videos.list` response as each video's playability and length. */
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
        // An age-restricted video asks a signed-in adult to confirm, and an
        // embedded player cannot.
        item.contentDetails?.contentRating?.ytRating !== 'ytAgeRestricted' &&
        regionOk,
      durationSeconds: parseIsoDuration(item.contentDetails?.duration),
    });
  }
  return out;
}

/**
 * The candidates worth showing, in the search's order, at most five: playable,
 * not a Short, and not a full lecture — unless lectures are all there is, when
 * they make up the two a question should have. A candidate the details call
 * did not return was deleted or made private since the search indexed it.
 */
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
    const kept = { ...video, durationSeconds: seconds };
    (seconds !== null && seconds > MAX_SECONDS ? long : fit).push(kept);
  }
  const videos = fit.length >= QUESTION_VIDEOS.min ? fit : [...fit, ...long];
  return videos.slice(0, QUESTION_VIDEOS.max);
}

/** Case and spacing are not meaning, so they are not separate cache entries. */
function cacheKey(query: string): string {
  const normalized = query.trim().replace(/\s+/g, ' ').toLowerCase();
  // v2: results carry a length, and only videos the details check passed.
  return `yt-search:v2:${createHash('sha256').update(normalized).digest('hex')}`;
}

/** The API's reason for a refusal ("quotaExceeded", "keyInvalid"), for the log. */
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
    part: 'contentDetails,status',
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
    // Playable outside youtube.com, which is the only place a student sees it.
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
    // 403 is almost always the daily quota, which resets at midnight Pacific
    // time; there is nothing to retry. The key never appears in the log.
    logger.warn('YouTube search failed', {
      status: response.status,
      reason: await refusalReason(response),
    });
    return [];
  }
  const candidates = parseYouTubeSearch(await response.json(), SEARCH_CANDIDATES);
  if (candidates.length === 0) return [];
  // The search already asked for embeddable videos; when the details call
  // fails, that is the best there is.
  const details = await fetchDetails(candidates.map((video) => video.id)).catch(() => null);
  return details ? keepPlayable(candidates, details) : candidates.slice(0, QUESTION_VIDEOS.max);
}

/**
 * Up to five playable videos for `query`, or none.
 *
 * Cached by query for a week, and with no tenant in the key — the exception
 * the tenant-in-every-key rule allows for the same reason as the video hint:
 * the value is YouTube's public answer to a query string, with no student,
 * school or result in it, and every school asking about the same sub-topic is
 * what makes the cache worth having. An empty answer is not cached: a quota
 * miss today is not a verdict for tomorrow.
 */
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

/** One question's searches, most specific first — `questionVideoQueries` builds them. */
export interface QuestionVideoSearch {
  specific: string | null;
  general: string;
  broad: string | null;
}

/**
 * Two to five videos for each question, in the questions' order, spending at
 * most `maxSearches` searches between them.
 *
 * Quota decides the order. Every sub-topic is searched first, because those
 * searches are shared — a paper's thirty questions sit in a handful of
 * sub-topics — and give every question something. What is left goes on each
 * question's own search, which puts the most relevant videos first, and then
 * on the topic for any question still short of two. A search already run, in
 * this paper or (through the cache) any other, is not run again.
 *
 * Never throws: a failed or skipped search is a question with fewer videos,
 * which the editor shows and the teacher can find again.
 */
export async function findQuestionVideos(
  questions: readonly QuestionVideoSearch[],
  options: {
    maxSearches: number;
    /** Epoch ms after which no new search starts. */
    deadline?: number;
    /** The search to run; tests pass their own. */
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
