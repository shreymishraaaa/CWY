import { logger } from '@cwy/config';
import { getRedis } from './redis';

const REPORT_TTL_SECONDS = 60 * 60;
const TEACHER_OVERVIEW_TTL_SECONDS = 5 * 60;

export type ReportType =
  'marks-breakdown' | 'question-wise' | 'topic-wise' | 'time-analysis' | 'progress-dashboard';

function reportKey(scopeId: string, type: ReportType): string {
  const shape = REPORT_SHAPE[type];
  return `report:${scopeId}:${type}${shape ? `:s${shape}` : ''}`;
}

const REPORT_SHAPE: Partial<Record<ReportType, number>> = { 'topic-wise': 2 };

export function teacherOverviewKey(tenantId: string, paperId: string): string {
  return `teacher-overview:${tenantId}:${paperId}`;
}

async function getOrSet<T>(key: string, ttlSeconds: number, compute: () => Promise<T>): Promise<T> {
  const redis = getRedis();
  let cacheKey: string;
  try {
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

export async function invalidateAssessmentReports(input: {
  tenantId: string;
  studentId: string;
  studentPaperId: string;
  paperId: string;
  board: string;
  grade: string;
}): Promise<void> {
  const { tenantId, studentId, studentPaperId, paperId, board, grade } = input;
  await invalidateCacheKeys([
    ...(['marks-breakdown', 'question-wise', 'topic-wise', 'time-analysis'] as const).map((type) =>
      reportKey(studentPaperId, type),
    ),
    reportKey(`${tenantId}:${studentId}:${board}:${grade}`, 'progress-dashboard'),
    teacherOverviewKey(tenantId, paperId),
  ]);
}

export const IN_FLIGHT_TTL_SECONDS = 60;
export const RESULT_TTL_SECONDS = 600;

export async function claimInFlight(key: string): Promise<boolean> {
  try {
    const claimed = await getRedis().set(key, '1', 'EX', IN_FLIGHT_TTL_SECONDS, 'NX');
    return claimed === 'OK';
  } catch (err) {
    logger.warn('In-flight claim failed; proceeding', { key, err: (err as Error).message });
    return true;
  }
}

export async function releaseInFlight(key: string): Promise<void> {
  try {
    await getRedis().del(key);
  } catch {}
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
  } catch {}
}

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
    const [count] = (await getRedis().eval(WINDOW_SCRIPT, 1, key, String(2 * 86_400_000))) as [
      number,
      number,
    ];
    return count <= max;
  } catch (err) {
    logger.warn('Daily quota check unavailable; allowing', {
      scope,
      err: (err as Error).message,
    });
    return true;
  }
}

const REFUND_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 1 then
  return redis.call('DECR', KEYS[1])
end
return 0
`;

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

const AI_HINT_TTL_SECONDS = 30 * 24 * 60 * 60;

export async function getOrSetVideoHint<T>(
  questionId: string,
  optionIdx: number,
  compute: () => Promise<T | null>,
): Promise<T | null> {
  return getOrSetAiHint(`video-hint:${questionId}:${optionIdx}`, compute);
}

export async function getOrSetTheoryHint<T>(
  questionId: string,
  compute: () => Promise<T | null>,
): Promise<T | null> {
  return getOrSetAiHint(`theory-hint:${questionId}`, compute);
}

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

export async function readScaffoldSteps<T>(questionId: string): Promise<T | null> {
  const cached = await getRedis().get(scaffoldStepsKey(questionId, true));
  return cached ? (JSON.parse(cached) as T) : null;
}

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
