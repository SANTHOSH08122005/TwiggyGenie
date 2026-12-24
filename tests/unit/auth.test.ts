import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import {
  extractBearerToken,
  generateBearerToken,
  hashToken,
} from "@/server/auth/tokens";
import { checkRateLimit } from "@/server/auth/rate-limit";

describe("password hashing (scrypt)", () => {
  it("hashes passwords with unique salts and verifies matching password", async () => {
    const h1 = await hashPassword("correct horse battery staple");
    const h2 = await hashPassword("correct horse battery staple");

    expect(h1).not.toEqual(h2);
    expect(h1.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("correct horse battery staple", h1)).toBe(true);
    expect(await verifyPassword("wrong password", h1)).toBe(false);
  });

  it("rejects malformed stored hashes safely", async () => {
    expect(await verifyPassword("abc", "")).toBe(false);
    expect(await verifyPassword("abc", "plain$hash")).toBe(false);
    expect(await verifyPassword("abc", "scrypt$bad$r$p$aa$bb")).toBe(false);
  });
});

describe("opaque bearer tokens & SHA-256 hashing", () => {
  it("generates unique prefixed tokens and deterministic SHA-256 hashes", () => {
    const a = generateBearerToken();
    const b = generateBearerToken();

    expect(a.rawToken.startsWith("twg_")).toBe(true);
    expect(a.rawToken).not.toBe(b.rawToken);
    expect(a.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashToken(a.rawToken)).toBe(a.tokenHash);
    expect(a.tokenHash).not.toContain(a.rawToken);
  });

  it("extracts Bearer tokens strictly", () => {
    expect(extractBearerToken("Bearer twg_abc123")).toBe("twg_abc123");
    expect(extractBearerToken("bearer   twg_abc123")).toBe("twg_abc123");
    expect(extractBearerToken("Basic abc")).toBeNull();
    expect(extractBearerToken("Bearer ")).toBeNull();
    expect(extractBearerToken(null)).toBeNull();
  });
});

describe("rate limiter", () => {
  it("enforces fixed-window limit and resets after window elapses", () => {
    const key = `unit-test-${Date.now()}`;
    expect(checkRateLimit(key, 2, 1000, 100).allowed).toBe(true);
    expect(checkRateLimit(key, 2, 1000, 200).allowed).toBe(true);
    expect(checkRateLimit(key, 2, 1000, 300).allowed).toBe(false);
    expect(checkRateLimit(key, 2, 1000, 1200).allowed).toBe(true);
  });
});
