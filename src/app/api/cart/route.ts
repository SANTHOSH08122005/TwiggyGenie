import { NextResponse } from "next/server";
import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError } from "@/server/http";
import { clearCart, viewCart } from "@/server/services/cart.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    const cart = await viewCart(auth.user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    const cart = await clearCart(auth.user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}
