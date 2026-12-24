import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

/**
 * Interactive transaction options sized for remote managed PostgreSQL latency
 * (e.g. cross-region Neon pooler) without weakening transaction atomicity.
 */
export const DB_TX_OPTIONS = {
  maxWait: 5_000,
  timeout: 15_000,
} as const;
