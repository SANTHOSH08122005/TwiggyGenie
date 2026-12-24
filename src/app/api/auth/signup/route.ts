import { NextResponse } from "next/server";
import { signupSchema } from "@/lib/schemas/auth";
import {
  attachRateLimitHeaders,
  consumeRateLimit,
  createRateLimitError,
  getClientIp,
  hashRateLimitKey,
} from "@/server/auth/rate-limit";
import { signupUser } from "@/server/auth/service";
import { attachSessionCookie } from "@/server/auth/session";
import { getEnv } from "@/server/env";
import { handleRouteError, parseJsonBody } from "@/server/http";

export const runtime = "nodejs";

const SIGNUP_WINDOW_MS = 60 * 60 * 1000;

export async function POST(request: Request) {
  try {
    const { AUTH_SIGNUP_RATE_LIMIT_PER_HOUR } = getEnv();
    const ip = getClientIp(request);

    const rate = await consumeRateLimit({
      key: hashRateLimitKey("auth-signup-ip", ip),
      limit: AUTH_SIGNUP_RATE_LIMIT_PER_HOUR,
      windowMs: SIGNUP_WINDOW_MS,
    });
    if (!rate.allowed) {
      throw createRateLimitError(
        rate,
        "Too many signup attempts. Please try again later."
      );
    }

    const body = await parseJsonBody(request);
    const input = signupSchema.parse(body);
    const { user, session, mcpToken } = await signupUser(input);

    const response = NextResponse.json(
      {
        user,
        mcp_token: mcpToken, // Returned once on creation; only SHA-256 hash is stored
      },
      { status: 201 }
    );
    attachSessionCookie(response, session.rawToken, session.expiresAt);
    attachRateLimitHeaders(response, rate);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
