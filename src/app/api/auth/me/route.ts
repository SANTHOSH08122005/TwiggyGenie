import { NextResponse } from "next/server";
import { authenticateRequest } from "@/server/auth/context";
import { toPublicUserDTO } from "@/server/auth/service";
import { handleRouteError } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    return NextResponse.json({ user: toPublicUserDTO(auth.user) });
  } catch (err) {
    return handleRouteError(err);
  }
}
