import { NextResponse } from "next/server";
import { dishIdSchema, updateCartItemSchema } from "@/lib/schemas/commerce";
import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError, parseJsonBody } from "@/server/http";
import {
  removeCartItem,
  updateCartItemQuantity,
} from "@/server/services/cart.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ dishId: string }> }
) {
  try {
    const auth = await authenticateRequest(request);
    const { dishId: rawDishId } = await context.params;
    const dishId = dishIdSchema.parse(rawDishId);
    const body = await parseJsonBody(request);
    const input = updateCartItemSchema.parse(body);
    const result = await updateCartItemQuantity(auth.user, dishId, input.quantity);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ dishId: string }> }
) {
  try {
    const auth = await authenticateRequest(request);
    const { dishId: rawDishId } = await context.params;
    const dishId = dishIdSchema.parse(rawDishId);
    const result = await removeCartItem(auth.user, dishId);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
