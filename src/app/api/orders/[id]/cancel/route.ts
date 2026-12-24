import { NextResponse } from "next/server";
import { cancelOrderSchema } from "@/lib/schemas/commerce";
import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError, parseOptionalJsonBody } from "@/server/http";
import { cancelOrder } from "@/server/services/order.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateRequest(request);
    const { id } = await context.params;
    const body = await parseOptionalJsonBody(request);
    const input = cancelOrderSchema.parse(body);
    const result = await cancelOrder(auth.user, id, input);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
