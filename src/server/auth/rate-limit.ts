import crypto from "node:crypto";
import type { NextResponse } from "next/server";
import { prisma } from "@/server/db";
import { DomainError } from "@/server/domain/errors";
import { extractSafeError } from "@/server/logging";

interface RateBucket {
  count: number;
  resetAt: number;
}

const MAX_MEMORY_BUCKETS = 10_000;
const CLEANUP_PROBABILITY = 0.01;
const MAX_IDENTIFIER_LENGTH = 64;

const buckets = new Map<string, RateBucket>();

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
  backend: "postgres" | "memory";
}

function pruneMemoryBuckets(now: number): void {
  for (const [k, bucket] of buckets) {
    if (now >= bucket.resetAt) {
      buckets.delete(k);
    }
  }
  while (buckets.size >= MAX_MEMORY_BUCKETS) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) break;
    buckets.delete(oldestKey);
  }
}

/**
 * Hashes sensitive identifiers (email, IP, userId) before storing rate-limit
 * bucket keys in PostgreSQL or memory.
 */
export function hashRateLimitKey(scope: string, identifier: string): string {
  const digest = crypto
    .createHash("sha256")
    .update(`${scope}:${identifier.trim().toLowerCase()}`, "utf8")
    .digest("hex")
    .slice(0, 32);
  return `${scope}:${digest}`;
}

/**
 * Bounded fixed-window in-memory rate limiter (synchronous).
 * Suitable for unit tests and as a single-process fallback when PostgreSQL is
 * temporarily unavailable.
 */
export function checkRateLimit(
  key: string,
  limit: number,
  windowMs = 60_000,
  now = Date.now()
): RateLimitResult {
  if (buckets.size >= MAX_MEMORY_BUCKETS) {
    pruneMemoryBuckets(now);
  }

  const existing = buckets.get(key);
  if (!existing || now >= existing.resetAt) {
    const resetAt = now + windowMs;
    buckets.set(key, { count: 1, resetAt });
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - 1),
      resetAt,
      retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)),
      backend: "memory",
    };
  }

  const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  if (existing.count >= limit) {
    return {
      allowed: false,
      limit,
      remaining: 0,
      resetAt: existing.resetAt,
      retryAfterSeconds,
      backend: "memory",
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - existing.count),
    resetAt: existing.resetAt,
    retryAfterSeconds,
    backend: "memory",
  };
}

/**
 * Clears the in-memory fallback buckets (used in unit tests).
 */
export function resetMemoryRateLimits(): void {
  buckets.clear();
}

/**
 * Shared atomic fixed-window rate limiter backed by PostgreSQL so limits hold
 * across serverless functions and multi-instance deployments with zero extra
 * infrastructure. Falls back cleanly to the bounded in-memory limiter if the
 * database upsert encounters a transient error.
 */
export async function consumeRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
  now?: number;
  store?: "postgres" | "memory";
}): Promise<RateLimitResult> {
  const nowMs = params.now ?? Date.now();
  const safeLimit = Math.max(1, Math.floor(params.limit));
  const safeWindowMs = Math.max(1_000, Math.floor(params.windowMs));

  if (params.store === "memory") {
    return checkRateLimit(params.key, safeLimit, safeWindowMs, nowMs);
  }

  const nowDate = new Date(nowMs);
  const newResetAt = new Date(nowMs + safeWindowMs);

  try {
    const rows = await prisma.$queryRaw<Array<{ count: number; reset_at: Date }>>`
      INSERT INTO "rate_limit_buckets" ("key", "count", "reset_at")
      VALUES (${params.key}, 1, ${newResetAt})
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE
          WHEN "rate_limit_buckets"."reset_at" <= ${nowDate} THEN 1
          ELSE "rate_limit_buckets"."count" + 1
        END,
        "reset_at" = CASE
          WHEN "rate_limit_buckets"."reset_at" <= ${nowDate} THEN ${newResetAt}
          ELSE "rate_limit_buckets"."reset_at"
        END
      RETURNING "count", "reset_at"
    `;

    const row = rows[0];
    if (!row) {
      return checkRateLimit(params.key, safeLimit, safeWindowMs, nowMs);
    }

    // Opportunistically prune expired rows so the table stays tiny without cron.
    if (Math.random() < CLEANUP_PROBABILITY) {
      void prisma.$executeRaw`
        DELETE FROM "rate_limit_buckets" WHERE "reset_at" <= ${nowDate}
      `.catch(() => undefined);
    }

    const count = Number(row.count);
    const resetAt = new Date(row.reset_at).getTime();
    const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - nowMs) / 1000));
    const allowed = count <= safeLimit;

    return {
      allowed,
      limit: safeLimit,
      remaining: allowed ? Math.max(0, safeLimit - count) : 0,
      resetAt,
      retryAfterSeconds,
      backend: "postgres",
    };
  } catch (err) {
    console.warn("[rate-limit:postgres_fallback]", extractSafeError(err));
    return checkRateLimit(params.key, safeLimit, safeWindowMs, nowMs);
  }
}

export function createRateLimitError(
  result: RateLimitResult,
  message: string
): DomainError {
  return new DomainError("RATE_LIMITED", message, 429, {
    retry_after_seconds: result.retryAfterSeconds,
  });
}

export function attachRateLimitHeaders(
  response: NextResponse | Response,
  result: RateLimitResult
): void {
  response.headers.set("X-RateLimit-Limit", String(result.limit));
  response.headers.set("X-RateLimit-Remaining", String(result.remaining));
  response.headers.set(
    "X-RateLimit-Reset",
    String(Math.ceil(result.resetAt / 1000))
  );
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, MAX_IDENTIFIER_LENGTH);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, MAX_IDENTIFIER_LENGTH);
  return "unknown";
}
