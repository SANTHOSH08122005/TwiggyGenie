import { NextResponse } from "next/server";
import { placeOrderSchema } from "@/lib/schemas/commerce";
import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError, parseJsonBody } from "@/server/http";
import { listOrders, placeOrder } from "@/server/services/order.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    const result = await listOrders(auth.user);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    const body = await parseJsonBody(request);
    const input = placeOrderSchema.parse(body);
    const order = await placeOrder(auth.user, input);
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
