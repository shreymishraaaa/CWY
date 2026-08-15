/**
 * Redis connection management.
 *
 * Everything here is LAZY. The old `src/lib/redis.ts` opened a connection at
 * module load, which meant merely importing anything downstream of it opened a
 * socket — that is why a route file in the old codebase duplicated a helper
 * rather than importing it, and why the integration tests had to close six
 * queues by hand. `docs/ARCHITECTURE.md` requires that packages not start
 * anything at import time, and these accessors are how that is honoured.
 */

import IORedis, { type RedisOptions } from 'ioredis';
import { env, logger } from '@cwy/config';

/**
 * Options for BullMQ. BullMQ is handed a plain options object rather than a
 * shared instance so it manages its own connections, which also avoids type
 * clashes with its bundled copy of ioredis.
 *
 * `maxRetriesPerRequest: null` is REQUIRED by BullMQ's blocking commands.
 */
export function redisConnectionOptions(): RedisOptions & { url: string } {
  return {
    url: env.REDIS_URL,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  };
}

let client: IORedis | null = null;

/**
 * A shared IORedis instance for direct (non-BullMQ) use: the rate limiter, the
 * doubt dedupe cache, the report cache and the SSE pub/sub relay.
 */
export function getRedis(): IORedis {
  if (!client) {
    client = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });
    client.on('error', (err) => logger.error('Redis error', { err: err.message }));
  }
  return client;
}

/**
 * A dedicated connection for subscribing.
 *
 * Redis puts a connection into subscriber mode, after which it cannot serve
 * normal commands — so a subscriber must never share the shared client.
 */
export function createSubscriber(): IORedis {
  const subscriber = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });
  subscriber.on('error', (err) => logger.error('Redis subscriber error', { err: err.message }));
  return subscriber;
}

/** Close the shared client. For graceful shutdown and test teardown. */
export async function closeRedis(): Promise<void> {
  if (client) {
    await client.quit();
    client = null;
  }
}
