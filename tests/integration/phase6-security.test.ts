import { afterEach, describe, expect, it } from "vitest";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { POST as signupPOST } from "@/app/api/auth/signup/route";
import { POST as chatPOST } from "@/app/api/chat/route";
import { POST as evalTokenPOST } from "@/app/api/eval/token/route";
import {
  consumeRateLimit,
  hashRateLimitKey,
} from "@/server/auth/rate-limit";
import { hashToken } from "@/server/auth/tokens";
import { prisma } from "@/server/db";

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)(
  "Phase 6 PostgreSQL-backed rate limiting integration tests",
  () => {
    const keysToClean: string[] = [];
    const userIdsToClean: string[] = [];

    afterEach(async () => {
      if (keysToClean.length > 0) {
        await prisma.rateLimitBucket
          .deleteMany({ where: { key: { in: keysToClean.splice(0) } } })
          .catch(() => {});
      }
      if (userIdsToClean.length > 0) {
        await prisma.user
          .deleteMany({ where: { id: { in: userIdsToClean.splice(0) } } })
          .catch(() => {});
      }
    });

    it("enforces atomic fixed-window limits across concurrent Postgres requests", async () => {
      const key = hashRateLimitKey("test-atomic", `run-${Date.now()}-${Math.random()}`);
      keysToClean.push(key);
      const baseNow = Date.now();

      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          consumeRateLimit({ key, limit: 3, windowMs: 60_000, now: baseNow })
        )
      );

      expect(results.every((r) => r.backend === "postgres")).toBe(true);
      expect(results.filter((r) => r.allowed).length).toBe(3);
      expect(results.filter((r) => !r.allowed).length).toBe(2);

      // Resets cleanly after the window elapses
      const afterReset = await consumeRateLimit({
        key,
        limit: 3,
        windowMs: 60_000,
        now: baseNow + 61_000,
      });
      expect(afterReset.allowed).toBe(true);
      expect(afterReset.remaining).toBe(2);
    });

    it("rate-limits POST /api/auth/login with 429 and Retry-After headers", async () => {
      const testIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
      keysToClean.push(hashRateLimitKey("auth-login-ip", testIp));
      keysToClean.push(
        hashRateLimitKey("auth-login-acct", `${testIp}:nobody@example.com`)
      );

      const makeReq = () =>
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": testIp,
          },
          body: JSON.stringify({
            email: "nobody@example.com",
            password: "wrong-password-123",
          }),
        });

      // Default per-account+IP cap is 10 within 15 minutes
      let lastRes: Response | null = null;
      for (let i = 0; i < 11; i += 1) {
        lastRes = await loginPOST(makeReq());
        if (i < 10) {
          expect(lastRes.status).toBe(401);
        }
      }

      expect(lastRes!.status).toBe(429);
      expect(Number(lastRes!.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    }, 20_000);

    it("rate-limits POST /api/auth/signup with 429 and Retry-After headers", async () => {
      const testIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
      keysToClean.push(hashRateLimitKey("auth-signup-ip", testIp));

      const makeReq = () =>
        new Request("http://localhost:3000/api/auth/signup", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": testIp,
          },
          // Invalid body triggers 400 after consuming rate-limit token, avoiding real user creation
          body: JSON.stringify({ email: "not-an-email" }),
        });

      let lastRes: Response | null = null;
      for (let i = 0; i < 11; i += 1) {
        lastRes = await signupPOST(makeReq());
        if (i < 10) {
          expect(lastRes.status).toBe(400);
        }
      }

      expect(lastRes!.status).toBe(429);
      expect(Number(lastRes!.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    }, 20_000);

    it("rejects malformed chat messages and rate-limits POST /api/chat per user", async () => {
      const evalIp = `192.0.2.${Math.floor(Math.random() * 200) + 1}`;
      keysToClean.push(hashRateLimitKey("eval-token", evalIp));
      const tokenRes = await evalTokenPOST(
        new Request("http://localhost:3000/api/eval/token", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": evalIp,
          },
          body: JSON.stringify({
            diet: "veg",
            allergens: [],
            city: "Bengaluru",
          }),
        })
      );
      expect(tokenRes.status).toBe(201);
      const { token } = (await tokenRes.json()) as { token: string };

      const apiToken = await prisma.apiToken.findUnique({
        where: { tokenHash: hashToken(token) },
        select: { userId: true },
      });
      expect(apiToken).not.toBeNull();
      userIdsToClean.push(apiToken!.userId);
      keysToClean.push(hashRateLimitKey("chat-user", apiToken!.userId));

      // First verify tightened message validation rejects non-message payloads with 400
      const invalidRes = await chatPOST(
        new Request("http://localhost:3000/api/chat", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            messages: [{ role: "invalid-role", content: "hi" }],
          }),
        })
      );
      expect(invalidRes.status).toBe(400);

      // Hit remaining 19 calls in the 20/min window; 21st call must return 429
      let res: Response | null = null;
      for (let i = 0; i < 20; i += 1) {
        res = await chatPOST(
          new Request("http://localhost:3000/api/chat", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              messages: [{ role: "invalid-role", content: "hi" }],
            }),
          })
        );
        if (i < 19) {
          expect(res.status).toBe(400);
        }
      }
      expect(res!.status).toBe(429);
      expect(Number(res!.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    }, 30_000);
  }
);
