import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { createObservedPostgresPool } from './postgres-operation.js';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter: new PrismaPg(createObservedPostgresPool({ connectionString: process.env.DATABASE_URL, max: 21, connectionTimeoutMillis: 5000, idleTimeoutMillis: 300000, query_timeout: 0, allowExitOnIdle: true }), { disposeExternalPool: true }),
    transactionOptions: { maxWait: 2000, timeout: 5000 },
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

