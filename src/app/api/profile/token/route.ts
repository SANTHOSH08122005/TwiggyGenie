import { NextResponse } from "next/server";
import { rotateUserWebToken } from "@/server/auth/bearer";
import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError } from "@/server/http";

export const runtime = "nodejs";

/**
 * Rotates the authenticated user's web-mcp bearer token and returns the
 * raw opaque token once. Only its SHA-256 hash is persisted.
 */
export async function POST(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    const rotated = await rotateUserWebToken(auth.userId);

    return NextResponse.json(
      {
        token: rotated.rawToken,
        token_id: rotated.id,
        label: rotated.label,
        created_at: rotated.createdAt.toISOString(),
        expires_at: rotated.expiresAt ? rotated.expiresAt.toISOString() : null,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
