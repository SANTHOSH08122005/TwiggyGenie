import { NextResponse } from "next/server";
import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError } from "@/server/http";
import {
  deleteUserConversation,
  getUserConversation,
} from "@/server/agent/conversations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateRequest(request);
    const { id } = await context.params;
    const conversation = await getUserConversation(auth.userId, id);
    return NextResponse.json({ conversation });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateRequest(request);
    const { id } = await context.params;
    const result = await deleteUserConversation(auth.userId, id);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
