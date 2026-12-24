import { NextResponse } from "next/server";
import { menuQuerySchema, restaurantIdSchema } from "@/lib/schemas/commerce";
import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError } from "@/server/http";
import { getRestaurantMenu } from "@/server/services/catalog.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateRequest(request);
    const { id } = await context.params;
    const restaurantId = restaurantIdSchema.parse(id);

    const url = new URL(request.url);
    const rawParams: Record<string, string> = {};
    for (const [key, value] of url.searchParams.entries()) {
      rawParams[key] = value;
    }

    const query = menuQuerySchema.parse(rawParams);
    const result = await getRestaurantMenu(auth.user, restaurantId, query);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
