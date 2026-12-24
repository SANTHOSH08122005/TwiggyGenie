import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { DomainError, errorResponseBody } from "@/server/domain/errors";
import { extractSafeError } from "@/server/logging";

export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new DomainError("INVALID_JSON", "Request body must be valid JSON.", 400);
  }
}

export async function parseOptionalJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new DomainError("INVALID_JSON", "Request body must be valid JSON.", 400);
  }
}

export function handleRouteError(
  err: unknown,
  options?: { requestId?: string }
): NextResponse {
  if (err instanceof DomainError) {
    const response = NextResponse.json(errorResponseBody(err), {
      status: err.httpStatus,
    });
    if (err.httpStatus === 401) {
      response.headers.set("WWW-Authenticate", 'Bearer realm="twiggy-mcp"');
    }
    if (
      err.httpStatus === 429 &&
      typeof err.details?.retry_after_seconds === "number"
    ) {
      response.headers.set(
        "Retry-After",
        String(Math.max(1, Math.ceil(err.details.retry_after_seconds)))
      );
    }
    if (options?.requestId) {
      response.headers.set("X-Request-Id", options.requestId);
    }
    return response;
  }

  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed.",
          details: {
            issues: err.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            })),
          },
        },
      },
      { status: 400 }
    );
  }

  const requestId = options?.requestId ?? crypto.randomUUID();
  console.error("[api:unhandled_error]", {
    requestId,
    ...extractSafeError(err),
  });
  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected server error occurred.",
        request_id: requestId,
      },
    },
    {
      status: 500,
      headers: { "X-Request-Id": requestId },
    }
  );
}
