import { NextResponse } from "next/server";
import { previewOrderSchema } from "@/lib/schemas/commerce";
import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError, parseOptionalJsonBody } from "@/server/http";
import { previewOrder } from "@/server/services/order.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    const body = await parseOptionalJsonBody(request);
    const input = previewOrderSchema.parse(body);
    const preview = await previewOrder(auth.user, input);
    return NextResponse.json(preview);
  } catch (err) {
    return handleRouteError(err);
  }
}
