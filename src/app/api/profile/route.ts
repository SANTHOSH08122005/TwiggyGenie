import { NextResponse } from "next/server";
import { updateProfileSchema } from "@/lib/schemas/auth";
import { authenticateRequest } from "@/server/auth/context";
import { getUserProfile, updateUserProfile } from "@/server/auth/service";
import { handleRouteError, parseJsonBody } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    const user = await getUserProfile(auth.userId);
    return NextResponse.json({ user });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    const body = await parseJsonBody(request);
    const input = updateProfileSchema.parse(body);
    const user = await updateUserProfile(auth.userId, input);
    return NextResponse.json({ user });
  } catch (err) {
    return handleRouteError(err);
  }
}
