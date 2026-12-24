import { NextResponse } from "next/server";
import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError } from "@/server/http";
import { trackOrder } from "@/server/services/order.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateRequest(request);
    const { id } = await context.params;
    const order = await trackOrder(auth.user, id);
    return NextResponse.json(order);
  } catch (err) {
    return handleRouteError(err);
  }
}
