import { NextResponse } from "next/server";
import { evalTokenRequestSchema } from "@/lib/schemas/auth";
import {
  attachRateLimitHeaders,
  consumeRateLimit,
  createRateLimitError,
  getClientIp,
  hashRateLimitKey,
} from "@/server/auth/rate-limit";
import { createEvalUserAndToken } from "@/server/auth/service";
import { getEnv } from "@/server/env";
import { handleRouteError, parseJsonBody } from "@/server/http";

export const runtime = "nodejs";

/**
 * Mandatory automated evaluation token contract.
 * Creates a fresh isolated user with the requested profile and returns { token }.
 */
export async function POST(request: Request) {
  try {
    const { EVAL_RATE_LIMIT_PER_MIN } = getEnv();
    const ip = getClientIp(request);
    const rate = await consumeRateLimit({
      key: hashRateLimitKey("eval-token", ip),
      limit: EVAL_RATE_LIMIT_PER_MIN,
      windowMs: 60_000,
    });
    if (!rate.allowed) {
      throw createRateLimitError(
        rate,
        "Too many eval token requests. Please retry shortly."
      );
    }

    const body = await parseJsonBody(request);
    const input = evalTokenRequestSchema.parse(body);
    const result = await createEvalUserAndToken(input);

    const response = NextResponse.json(result, { status: 201 });
    attachRateLimitHeaders(response, rate);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
