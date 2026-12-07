import IORedis, { type RedisOptions } from 'ioredis';
import { env, logger } from '@cwy/config';

export function redisConnectionOptions(): RedisOptions & { url: string } {
  return {
    url: env.REDIS_URL,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  };
}

let client: IORedis | null = null;

export function getRedis(): IORedis {
  if (!client) {
    client = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });
    client.on('error', (err) => logger.error('Redis error', { err: err.message }));
  }
  return client;
}

export function createSubscriber(): IORedis {
  const subscriber = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });
  subscriber.on('error', (err) => logger.error('Redis subscriber error', { err: err.message }));
  return subscriber;
}

export async function closeRedis(): Promise<void> {
  if (client) {
    await client.quit();
    client = null;
  }
}
