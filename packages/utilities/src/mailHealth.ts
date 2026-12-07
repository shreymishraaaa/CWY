import { logger } from '@cwy/config';
import { getRedis } from './redis';

const KEEP_SECONDS = 2 * 24 * 3600;

export function mailHourKey(at: Date = new Date()): string {
  return at.toISOString().slice(0, 13);
}

export function maskEmailsIn(text: string): string {
  return text.replace(
    /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g,
    '$1***@$2',
  );
}

export interface MailFailure {
  subject: string;
  error: string;
  source: 'api' | 'worker';
  at: string;
}

const failuresKey = (hour: string) => `mail:failures:${hour}`;

export async function recordMailFailure(
  failure: Omit<MailFailure, 'at'>,
  at: Date = new Date(),
): Promise<void> {
  try {
    const key = failuresKey(mailHourKey(at));
    const last: MailFailure = {
      ...failure,
      error: maskEmailsIn(failure.error).slice(0, 300),
      at: at.toISOString(),
    };
    await getRedis()
      .multi()
      .incr(key)
      .expire(key, KEEP_SECONDS)
      .set(`${key}:last`, JSON.stringify(last), 'EX', KEEP_SECONDS)
      .exec();
  } catch (err) {
    logger.warn('Could not record a mail failure', { err: (err as Error).message });
  }
}

export async function mailFailuresIn(
  hour: string,
): Promise<{ count: number; last: MailFailure | null }> {
  const redis = getRedis();
  const key = failuresKey(hour);
  const [count, last] = await Promise.all([redis.get(key), redis.get(`${key}:last`)]);
  return { count: Number(count ?? 0), last: last ? (JSON.parse(last) as MailFailure) : null };
}
