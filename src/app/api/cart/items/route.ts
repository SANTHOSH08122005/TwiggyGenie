import { NextResponse } from "next/server";
import { addToCartSchema } from "@/lib/schemas/commerce";
import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError, parseJsonBody } from "@/server/http";
import { mutateCartItem } from "@/server/services/cart.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    const body = await parseJsonBody(request);
    const input = addToCartSchema.parse(body);
    const result = await mutateCartItem(auth.user, input);
    const status = result.action === "added" ? 201 : 200;
    return NextResponse.json(result, { status });
  } catch (err) {
    return handleRouteError(err);
  }
}
