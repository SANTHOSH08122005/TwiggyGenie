import { NextResponse } from "next/server";
import { loginSchema } from "@/lib/schemas/auth";
import {
  attachRateLimitHeaders,
  consumeRateLimit,
  createRateLimitError,
  getClientIp,
  hashRateLimitKey,
} from "@/server/auth/rate-limit";
import { loginUser } from "@/server/auth/service";
import { attachSessionCookie } from "@/server/auth/session";
import { getEnv } from "@/server/env";
import { handleRouteError, parseJsonBody } from "@/server/http";

export const runtime = "nodejs";

const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export async function POST(request: Request) {
  try {
    const { AUTH_LOGIN_RATE_LIMIT_PER_15M } = getEnv();
    const ip = getClientIp(request);

    const ipRate = await consumeRateLimit({
      key: hashRateLimitKey("auth-login-ip", ip),
      limit: AUTH_LOGIN_RATE_LIMIT_PER_15M,
      windowMs: LOGIN_WINDOW_MS,
    });
    if (!ipRate.allowed) {
      throw createRateLimitError(
        ipRate,
        "Too many login attempts. Please wait before trying again."
      );
    }

    const body = await parseJsonBody(request);
    const input = loginSchema.parse(body);

    // Stricter per-account+IP bucket to curb credential stuffing on a single email.
    const accountLimit = Math.max(1, Math.min(10, AUTH_LOGIN_RATE_LIMIT_PER_15M));
    const accountRate = await consumeRateLimit({
      key: hashRateLimitKey("auth-login-acct", `${ip}:${input.email}`),
      limit: accountLimit,
      windowMs: LOGIN_WINDOW_MS,
    });
    if (!accountRate.allowed) {
      throw createRateLimitError(
        accountRate,
        "Too many login attempts for this account. Please wait before trying again."
      );
    }

    const { user, session } = await loginUser(input);

    const response = NextResponse.json({ user }, { status: 200 });
    attachSessionCookie(response, session.rawToken, session.expiresAt);
    attachRateLimitHeaders(response, accountRate);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
