import { NextResponse } from "next/server";
import {
  clearSessionCookie,
  getSessionTokenFromRequest,
  revokeSessionToken,
} from "@/server/auth/session";
import { handleRouteError } from "@/server/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const rawToken = await getSessionTokenFromRequest(request);
    if (rawToken) {
      await revokeSessionToken(rawToken);
    }

    const response = NextResponse.json({ ok: true }, { status: 200 });
    clearSessionCookie(response);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
