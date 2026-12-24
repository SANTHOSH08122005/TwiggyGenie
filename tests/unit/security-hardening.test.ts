import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig, { buildSecurityHeaders } from "../../next.config";
import {
  checkRateLimit,
  consumeRateLimit,
  getClientIp,
  hashRateLimitKey,
  resetMemoryRateLimits,
} from "@/server/auth/rate-limit";
import { DomainError } from "@/server/domain/errors";
import { handleRouteError } from "@/server/http";
import { extractSafeError, redactSecrets } from "@/server/logging";
import { prisma } from "@/server/db";
import { GET as healthGET } from "@/app/api/health/route";

describe("Phase 6 HTTP security headers (next.config.ts)", () => {
  it("disables X-Powered-By and sets hardened headers in production", async () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    expect(typeof nextConfig.headers).toBe("function");

    const rules = await nextConfig.headers!();
    expect(rules.length).toBeGreaterThanOrEqual(1);
    expect(rules[0].source).toBe("/(.*)");

    const prodHeaders = new Map(
      buildSecurityHeaders(true).map((h) => [h.key, h.value])
    );
    expect(prodHeaders.get("X-Content-Type-Options")).toBe("nosniff");
    expect(prodHeaders.get("X-Frame-Options")).toBe("DENY");
    expect(prodHeaders.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(prodHeaders.get("Strict-Transport-Security")).toContain(
      "max-age=31536000"
    );
    expect(prodHeaders.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    expect(prodHeaders.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
    expect(prodHeaders.get("X-DNS-Prefetch-Control")).toBe("off");
    expect(prodHeaders.get("Permissions-Policy")).toContain("camera=()");

    const csp = prodHeaders.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(csp).not.toContain("'unsafe-eval'");

    const devHeaders = new Map(
      buildSecurityHeaders(false).map((h) => [h.key, h.value])
    );
    expect(devHeaders.has("Strict-Transport-Security")).toBe(false);
    expect(devHeaders.get("Content-Security-Policy")).toContain("'unsafe-eval'");
  });
});

describe("Phase 6 sanitized error logging & HTTP responses", () => {
  const originalDbUrl = process.env.DATABASE_URL;
  const originalApiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  afterEach(() => {
    process.env.DATABASE_URL = originalDbUrl;
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = originalApiKey;
    vi.restoreAllMocks();
  });

  it("redacts API keys, tokens, and PostgreSQL connection strings with passwords", () => {
    process.env.DATABASE_URL =
      "postgresql://twiggy_app:S3cr3tPass!99@db.example.internal:5432/neondb?sslmode=require";
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test_gemini_secret_key_xyz";

    const raw =
      "Connect failed for postgresql://twiggy_app:S3cr3tPass!99@db.example.internal:5432/neondb with S3cr3tPass!99 and Bearer twg_abc1234567890 plus test_gemini_secret_key_xyz and AQ.secretTokenValue12345 and ses_sessionSecret12345";
    const safe = redactSecrets(raw);

    expect(safe).not.toContain("S3cr3tPass!99");
    expect(safe).not.toContain("db.example.internal");
    expect(safe).not.toContain("twg_abc1234567890");
    expect(safe).not.toContain("test_gemini_secret_key_xyz");
    expect(safe).not.toContain("AQ.secretTokenValue12345");
    expect(safe).not.toContain("ses_sessionSecret12345");
    expect(safe).toContain("[REDACTED]");
  });

  it("extracts diagnostic error metadata without raw stacks or secrets", () => {
    const err = Object.assign(
      new Error("Prisma connect failed: postgresql://u:TopSecretPass@host/db"),
      {
        name: "PrismaClientInitializationError",
        code: "P1001",
        cause: Object.assign(new Error("ECONNREFUSED"), {
          name: "Error",
          code: "ECONNREFUSED",
        }),
      }
    );

    const safe = extractSafeError(err);
    expect(safe.errorName).toBe("PrismaClientInitializationError");
    expect(safe.errorCode).toBe("P1001");
    expect(safe.causeCode).toBe("ECONNREFUSED");
    expect(safe.errorMessage).not.toContain("TopSecretPass");
    expect(safe).not.toHaveProperty("stack");
  });

  it("handleRouteError sanitizes 500 logs and attaches X-Request-Id and Retry-After", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res429 = handleRouteError(
      new DomainError("RATE_LIMITED", "Slow down", 429, {
        retry_after_seconds: 12,
      })
    );
    expect(res429.status).toBe(429);
    expect(res429.headers.get("Retry-After")).toBe("12");

    const res500 = handleRouteError(
      Object.assign(
        new Error("Boom postgresql://admin:SuperSecretDbPwd@neon.host/db"),
        { code: "P1001" }
      ),
      { requestId: "req-test-1234" }
    );
    expect(res500.status).toBe(500);
    expect(res500.headers.get("X-Request-Id")).toBe("req-test-1234");
    const body = await res500.json();
    expect(body.error.request_id).toBe("req-test-1234");

    const logged = JSON.stringify(errSpy.mock.calls);
    expect(logged).toContain("P1001");
    expect(logged).toContain("req-test-1234");
    expect(logged).not.toContain("SuperSecretDbPwd");
  });

  it("/api/health logs sanitized diagnostics and returns 503 with request_id on DB error", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(
      Object.assign(
        new Error(
          "Can't reach postgresql://user:HealthDbSecret@db.host:5432/app"
        ),
        { code: "P1001" }
      )
    );

    const res = await healthGET(
      new Request("http://localhost:3000/api/health", {
        headers: { "x-request-id": "health-req-1" },
      })
    );
    expect(res.status).toBe(503);
    expect(res.headers.get("X-Request-Id")).toBe("health-req-1");
    const body = await res.json();
    expect(body).toEqual({
      status: "degraded",
      db: "error",
      request_id: "health-req-1",
    });

    const logged = JSON.stringify(errSpy.mock.calls);
    expect(logged).toContain("P1001");
    expect(logged).toContain("health-req-1");
    expect(logged).not.toContain("HealthDbSecret");
  });
});

describe("Phase 6 rate limiter utilities", () => {
  afterEach(() => {
    resetMemoryRateLimits();
    vi.restoreAllMocks();
  });

  it("hashes identifiers so raw emails and IPs are never stored in bucket keys", () => {
    const k1 = hashRateLimitKey("auth-login-acct", "1.2.3.4:Alice@Example.com");
    const k2 = hashRateLimitKey("auth-login-acct", "1.2.3.4:alice@example.com");
    expect(k1).toBe(k2);
    expect(k1.startsWith("auth-login-acct:")).toBe(true);
    expect(k1).not.toContain("alice");
    expect(k1).not.toContain("1.2.3.4");
  });

  it("normalizes and bounds x-forwarded-for client IPs", () => {
    const req = new Request("http://localhost/test", {
      headers: { "x-forwarded-for": "203.0.113.10, 10.0.0.1" },
    });
    expect(getClientIp(req)).toBe("203.0.113.10");

    const huge = new Request("http://localhost/test", {
      headers: { "x-forwarded-for": "a".repeat(200) },
    });
    expect(getClientIp(huge).length).toBe(64);
  });

  it("returns accurate retryAfterSeconds and falls back to memory on DB error", async () => {
    const k = `fallback-test-${Date.now()}`;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(prisma, "$queryRaw").mockRejectedValue(
      new Error("DB down postgresql://u:HiddenPass@h/db")
    );

    const r1 = await consumeRateLimit({ key: k, limit: 1, windowMs: 10_000, now: 1000 });
    expect(r1.allowed).toBe(true);
    expect(r1.backend).toBe("memory");

    const r2 = await consumeRateLimit({ key: k, limit: 1, windowMs: 10_000, now: 3000 });
    expect(r2.allowed).toBe(false);
    expect(r2.retryAfterSeconds).toBe(8);
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain("HiddenPass");

    // In-memory sync helper still works cleanly
    expect(checkRateLimit(`${k}-sync`, 1, 5000, 100).retryAfterSeconds).toBe(5);
  });
});
