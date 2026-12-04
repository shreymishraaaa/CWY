/**
 * Redis caches for computed reports.
 *
 * Every read and write is wrapped: a cache is an optimisation, so a Redis outage
 * must degrade to recomputing rather than failing the request.
 */

import { logger } from '@cwy/config';
import { getRedis } from './redis';

const REPORT_TTL_SECONDS = 60 * 60;
/** Shorter, because a teacher overview changes every time a student submits. */
const TEACHER_OVERVIEW_TTL_SECONDS = 5 * 60;

export type ReportType =
  'marks-breakdown' | 'question-wise' | 'topic-wise' | 'time-analysis' | 'progress-dashboard';

/**
 * `scopeId` must already identify the tenant.
 *
 * Per-paper reports pass a `studentPaperId`, which is globally unique and bound
 * to one workspace, so it carries the tenant implicitly. The progress dashboard
 * passes `{tenantId}:{studentId}:{board}:{grade}` explicitly, because
 * `studentId` alone does NOT imply a workspace.
 */
function reportKey(scopeId: string, type: ReportType): string {
  const shape = REPORT_SHAPE[type];
  return `report:${scopeId}:${type}${shape ? `:s${shape}` : ''}`;
}

/**
 * Bumped when a cached report gains a field, so a copy cached before the change
 * — up to an hour old — is recomputed rather than served without it. Every
 * read and invalidation goes through `reportKey`, so they move together.
 * Topic-wise is at 2: its topics carry their unit.
 */
const REPORT_SHAPE: Partial<Record<ReportType, number>> = { 'topic-wise': 2 };

/**
 * The teacher overview cache key.
 *
 * The tenant is not optional here, and this is the one cache key where omitting
 * it was an outright data leak rather than a stale read. A SEED paper is GLOBAL:
 * two different schools can both set the same past-year paper, and both
 * overviews were previously stored under `teacher-overview:{paperId}`. Whichever
 * school computed first populated the entry, and the second school's teacher was
 * served it — a roster of another school's students, with their names and bins,
 * for five minutes at a time.
 */
export function teacherOverviewKey(tenantId: string, paperId: string): string {
  return `teacher-overview:${tenantId}:${paperId}`;
}

/** Generic get-or-compute with a TTL. */
async function getOrSet<T>(key: string, ttlSeconds: number, compute: () => Promise<T>): Promise<T> {
  const redis = getRedis();
  let cacheKey: string;
  try {
    // A computation that began before a grade changed may finish afterwards.
    // Versioned keys keep that stale result out of the new reader's cache.
    const revision = (await redis.get(`${key}:revision`)) ?? '0';
    cacheKey = `${key}:v${revision}`;
    const cached = await redis.get(cacheKey);
    if (cached) return JSON.parse(cached) as T;
  } catch (err) {
    logger.warn('Cache read failed; recomputing', { key, err: (err as Error).message });
    return compute();
  }

  const fresh = await compute();
  try {
    await redis.set(cacheKey, JSON.stringify(fresh), 'EX', ttlSeconds);
  } catch (err) {
    logger.warn('Cache write failed', { key, err: (err as Error).message });
  }
  return fresh;
}

/** Get a cached report, or compute and cache it. */
export async function getOrSetReport<T>(
  scopeId: string,
  type: ReportType,
  compute: () => Promise<T>,
): Promise<T> {
  return getOrSet(reportKey(scopeId, type), REPORT_TTL_SECONDS, compute);
}

export async function getOrSetTeacherOverview<T>(
  tenantId: string,
  paperId: string,
  compute: () => Promise<T>,
): Promise<T> {
  return getOrSet(teacherOverviewKey(tenantId, paperId), TEACHER_OVERVIEW_TTL_SECONDS, compute);
}

/** Invalidate the teacher overview — call when a new student submits the paper. */
export async function invalidateTeacherOverview(tenantId: string, paperId: string): Promise<void> {
  try {
    await invalidateCacheKeys([teacherOverviewKey(tenantId, paperId)]);
  } catch (err) {
    logger.warn('Teacher overview invalidation failed', {
      tenantId,
      paperId,
      err: (err as Error).message,
    });
  }
}

async function invalidateCacheKeys(keys: string[]): Promise<void> {
  const transaction = getRedis().multi();
  for (const key of keys) {
    transaction.incr(`${key}:revision`).expire(`${key}:revision`, REPORT_TTL_SECONDS * 2);
  }
  const replies = await transaction.exec();
  if (!replies || replies.some(([err]) => err)) throw new Error('Report cache invalidation failed');
}

/** A teacher can resolve an answer after submission, when these caches already exist. */
export async function invalidateAssessmentReports(input: {
  tenantId: string;
  studentId: string;
  studentPaperId: string;
  paperId: string;
  board: string;
  grade: string;
}): Promise<void> {
  const { tenantId, studentId, studentPaperId, paperId, board, grade } = input;
  // Throw on failure so the worker retries invalidation even if grading committed.
  await invalidateCacheKeys([
    ...(['marks-breakdown', 'question-wise', 'topic-wise', 'time-analysis'] as const).map((type) =>
      reportKey(studentPaperId, type),
    ),
    reportKey(`${tenantId}:${studentId}:${board}:${grade}`, 'progress-dashboard'),
    teacherOverviewKey(tenantId, paperId),
  ]);
}

// ─────────────────────── Single-flight dedupe ───────────────────────
//
// Used by the interactive doubt endpoint: an identical question already in flight
// must not trigger a second paid model call, and a recent answer is replayed
// instead of recomputed.

export const IN_FLIGHT_TTL_SECONDS = 60;
export const RESULT_TTL_SECONDS = 600;

/** Claim an in-flight slot. False means an identical request is already running. */
export async function claimInFlight(key: string): Promise<boolean> {
  try {
    const claimed = await getRedis().set(key, '1', 'EX', IN_FLIGHT_TTL_SECONDS, 'NX');
    return claimed === 'OK';
  } catch (err) {
    // Fail open: better to risk a duplicate call than to refuse a student help.
    logger.warn('In-flight claim failed; proceeding', { key, err: (err as Error).message });
    return true;
  }
}

export async function releaseInFlight(key: string): Promise<void> {
  try {
    await getRedis().del(key);
  } catch {
    // The TTL will clear it.
  }
}

export async function getCachedResult<T>(key: string): Promise<T | null> {
  try {
    const cached = await getRedis().get(key);
    return cached ? (JSON.parse(cached) as T) : null;
  } catch {
    return null;
  }
}

export async function setCachedResult(key: string, value: unknown): Promise<void> {
  try {
    await getRedis().set(key, JSON.stringify(value), 'EX', RESULT_TTL_SECONDS);
  } catch {
    // Non-fatal.
  }
}

// ─────────────────────── Fixed-window rate limiting ───────────────────────

/**
 * INCR the window counter, stamping the TTL only when this call created the key.
 * Atomic, so there is no INCR-then-EXPIRE race that could leave an immortal
 * counter. Returns `[count, remaining-ttl-ms]`.
 */
const WINDOW_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return {current, redis.call('PTTL', KEYS[1])}
`;

export interface RateLimitVerdict {
  allowed: boolean;
  count: number;
  resetSeconds: number;
}

/**
 * Consume one unit from a fixed window.
 *
 * Redis-backed so the limit holds across ALL API instances — an in-memory
 * counter multiplies the effective limit by the instance count and resets on
 * every deploy. **Fails open** if Redis is unreachable: serving traffic beats
 * rate-limiting it.
 */
export async function consumeRateLimit({
  scope,
  bucket,
  windowMs,
  max,
}: {
  scope: string;
  bucket: string;
  windowMs: number;
  max: number;
}): Promise<RateLimitVerdict> {
  try {
    const [count, ttl] = (await getRedis().eval(
      WINDOW_SCRIPT,
      1,
      `rl:${scope}:${bucket}`,
      String(windowMs),
    )) as [number, number];
    const ttlMs = ttl > 0 ? ttl : windowMs;
    return { allowed: count <= max, count, resetSeconds: Math.ceil(ttlMs / 1000) };
  } catch (err) {
    logger.warn('Rate limiter unavailable; failing open', {
      scope,
      err: (err as Error).message,
    });
    return { allowed: true, count: 0, resetSeconds: Math.ceil(windowMs / 1000) };
  }
}

const dailyQuotaKey = (scope: string, userId: string, dayKey: string): string =>
  `quota:${scope}:${userId}:${dayKey}`;

/**
 * Per-day counter for the tutor caps. Separate from the window limiter because
 * the key must survive to the end of the IST day rather than a rolling window.
 *
 * Deliberately NOT tenant-scoped, unlike the caches above. This is a spend
 * control on a paid model, and the thing being controlled is one PERSON's daily
 * consumption. Adding the tenant would hand a student with memberships in two
 * workspaces twice the daily budget — and unlike a cache key, this one holds no
 * data, so a shared key leaks nothing.
 */
export async function consumeDailyQuota({
  scope,
  userId,
  dayKey,
  max,
}: {
  scope: string;
  userId: string;
  dayKey: string;
  max: number;
}): Promise<boolean> {
  try {
    const key = dailyQuotaKey(scope, userId, dayKey);
    const [count] = (await getRedis().eval(
      WINDOW_SCRIPT,
      1,
      key,
      // Two days, so the key outlives the IST day it belongs to under any clock skew.
      String(2 * 86_400_000),
    )) as [number, number];
    return count <= max;
  } catch (err) {
    logger.warn('Daily quota check unavailable; allowing', {
      scope,
      err: (err as Error).message,
    });
    return true;
  }
}

/** Decrement only a key that exists — DECR on a missing one would mint a TTL-less -1. */
const REFUND_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 1 then
  return redis.call('DECR', KEYS[1])
end
return 0
`;

/**
 * Give back one unit consumed by `consumeDailyQuota`, for a call that failed
 * before the student got anything for it. Pass the SAME `dayKey` the consume
 * used, so a call straddling midnight refunds the day it was charged to.
 * Best-effort: a refund that cannot reach Redis costs the student one turn.
 */
export async function refundDailyQuota({
  scope,
  userId,
  dayKey,
}: {
  scope: string;
  userId: string;
  dayKey: string;
}): Promise<void> {
  try {
    await getRedis().eval(REFUND_SCRIPT, 1, dailyQuotaKey(scope, userId, dayKey));
  } catch (err) {
    logger.warn('Daily quota refund unavailable', { scope, err: (err as Error).message });
  }
}

/** An AI hint depends only on the question (and an option), and changes only if they do. */
const AI_HINT_TTL_SECONDS = 30 * 24 * 60 * 60;

/**
 * Cache the third-attempt video search for one wrong option of one question.
 *
 * No tenant in the key, deliberately, and this is the exception the
 * tenant-in-every-key rule allows: the value is a function of the question's
 * own text and one option index — no student, no result, no roster goes in —
 * and a question id is a globally unique cuid that a school's private question
 * never shares. Every school asking about the same shared past-paper question
 * gets the same search, which is the point of caching it.
 *
 * A null (the model refused, failed or quoted an option) is NOT cached: the
 * sub-topic search is the fallback for this student, not a verdict for the next.
 */
export async function getOrSetVideoHint<T>(
  questionId: string,
  optionIdx: number,
  compute: () => Promise<T | null>,
): Promise<T | null> {
  return getOrSetAiHint(`video-hint:${questionId}:${optionIdx}`, compute);
}

/**
 * Cache the third-attempt theory note for one question.
 *
 * Keyed by the question alone — the note teaches the idea the question tests,
 * whichever option was chosen — and tenant-free for the reason the video hint
 * is: nothing but the question's own text goes in. A published question's
 * text never changes, so the note cannot go stale under it. A null is not
 * cached, as above.
 */
export async function getOrSetTheoryHint<T>(
  questionId: string,
  compute: () => Promise<T | null>,
): Promise<T | null> {
  return getOrSetAiHint(`theory-hint:${questionId}`, compute);
}

/**
 * Cache the Pink rung's step-by-step scaffold for one question. Keyed and
 * tenant-free exactly as the theory note is: only the question's own text goes
 * in. A null is not cached.
 *
 * A question with a picture has its own key: its steps were written looking
 * at the picture and carry visuals, so steps cached before they did are not
 * served in their place.
 */
export async function getOrSetScaffoldSteps<T>(
  questionId: string,
  compute: () => Promise<T | null>,
  pictured = false,
): Promise<T | null> {
  return getOrSetAiHint(scaffoldStepsKey(questionId, pictured), compute);
}

function scaffoldStepsKey(questionId: string, pictured: boolean): string {
  return pictured ? `scaffold-steps:pictured:${questionId}` : `scaffold-steps:${questionId}`;
}

/** A pictured question's cached steps, for the worker that draws their pictures. */
export async function readScaffoldSteps<T>(questionId: string): Promise<T | null> {
  const cached = await getRedis().get(scaffoldStepsKey(questionId, true));
  return cached ? (JSON.parse(cached) as T) : null;
}

/** Keep a pictured question's steps again, with the pictures now drawn. */
export async function writeScaffoldSteps<T>(questionId: string, steps: T): Promise<void> {
  await getRedis().set(
    scaffoldStepsKey(questionId, true),
    JSON.stringify(steps),
    'EX',
    AI_HINT_TTL_SECONDS,
  );
}

async function getOrSetAiHint<T>(key: string, compute: () => Promise<T | null>): Promise<T | null> {
  const redis = getRedis();
  try {
    const cached = await redis.get(key);
    if (cached) return JSON.parse(cached) as T;
  } catch (err) {
    logger.warn('Cache read failed; recomputing', { key, err: (err as Error).message });
  }

  const fresh = await compute();
  if (fresh === null) return null;
  try {
    await redis.set(key, JSON.stringify(fresh), 'EX', AI_HINT_TTL_SECONDS);
  } catch (err) {
    logger.warn('Cache write failed', { key, err: (err as Error).message });
  }
  return fresh;
}
