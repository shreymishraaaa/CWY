import { PrismaClient } from '@prisma/client';
import { env, isProduction } from '@cwy/config';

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
export type { Board, Grade } from '@cwy/config';

export * from './curriculum';
export * from './offerings';
export * from './content';
export * from './visibility';
export * from './variants';
