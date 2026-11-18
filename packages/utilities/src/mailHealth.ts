/**
 * A tally of email that failed to send, read by the platform super admins'
 * alert.
 *
 * Mail leaves from two processes — the API (password resets, verification)
 * and the worker (notifications, staff mail) — and Better Auth swallows the
 * API's failures, so a reset that never arrives shows the user "check your
 * inbox" and nothing else. Both processes count failures here, by hour; the
 * worker's mail-health job reads the hour and tells the super admins.
 *
 * Counting never throws: a Redis hiccup must not turn a failed email into a
 * failed request. Platform health, not workspace data — so the keys carry no
 * tenant, and the stored error has every address in it masked.
 */
import { logger } from '@cwy/config';
import { getRedis } from './redis';

/** Two days: the alert reads this hour and the last, and nothing older. */
const KEEP_SECONDS = 2 * 24 * 3600;

/** The UTC hour — "2026-11-18T14" — which is all the alert needs to bucket by. */
export function mailHourKey(at: Date = new Date()): string {
  return at.toISOString().slice(0, 13);
}

/** "priya@school.in" → "p***@school.in", wherever an address appears in a message. */
export function maskEmailsIn(text: string): string {
  return text.replace(
    /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g,
    '$1***@$2',
  );
}

export interface MailFailure {
  /** The email's subject — what kind of mail failed, never who it was for. */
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

/** How many sends failed in one hour, and the most recent of them. */
export async function mailFailuresIn(
  hour: string,
): Promise<{ count: number; last: MailFailure | null }> {
  const redis = getRedis();
  const key = failuresKey(hour);
  const [count, last] = await Promise.all([redis.get(key), redis.get(`${key}:last`)]);
  return { count: Number(count ?? 0), last: last ? (JSON.parse(last) as MailFailure) : null };
}
