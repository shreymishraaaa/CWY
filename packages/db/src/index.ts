import { PrismaClient } from '@prisma/client';
import { env, isProduction } from '@cwy/config';

/**
 * The shared Prisma client.
 *
 * A module-level singleton is safe here — unlike a Redis connection or a BullMQ
 * queue, Prisma opens its pool lazily on the first query, so importing this
 * module never establishes a connection. That is what lets `@cwy/core` depend on
 * the client without violating the rule that packages must not open sockets at
 * import time.
 *
 * In development the instance is cached on `globalThis` so `tsx watch` reloads
 * do not leak a new pool on every file change.
 */
const globalForPrisma = globalThis as unknown as { cwyPrisma?: PrismaClient };

function createClient(): PrismaClient {
  return new PrismaClient({
    log: isProduction ? ['error'] : ['warn', 'error'],
    datasources: { db: { url: env.DATABASE_URL } },
  });
}

export const prisma: PrismaClient = globalForPrisma.cwyPrisma ?? createClient();

if (!isProduction) globalForPrisma.cwyPrisma = prisma;

export type { PrismaClient };
export * from '@prisma/client';
// Boards and grades are codes, not Prisma enums — the tables hold the live list.
export type { Board, Grade } from '@cwy/config';

export * from './curriculum';
export * from './offerings';
export * from './content';
export * from './visibility';
export * from './variants';
