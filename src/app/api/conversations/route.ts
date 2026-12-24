import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError, parseOptionalJsonBody } from "@/server/http";
import {
  createUserConversation,
  listUserConversations,
} from "@/server/agent/conversations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
});

export async function GET(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    const conversations = await listUserConversations(auth.userId);
    return NextResponse.json({ conversations });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    const body = await parseOptionalJsonBody(request);
    const input = createConversationSchema.parse(body);
    const conversation = await createUserConversation(auth.userId, input.title);
    return NextResponse.json({ conversation }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
