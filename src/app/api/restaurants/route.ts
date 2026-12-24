import { NextResponse } from "next/server";
import { restaurantSearchSchema } from "@/lib/schemas/commerce";
import { authenticateRequest } from "@/server/auth/context";
import { handleRouteError } from "@/server/http";
import { searchRestaurants } from "@/server/services/catalog.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await authenticateRequest(request);
    const url = new URL(request.url);
    const rawParams: Record<string, string | string[]> = {};
    for (const [key, value] of url.searchParams.entries()) {
      const existing = rawParams[key];
      if (existing === undefined) {
        rawParams[key] = value;
      } else if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        rawParams[key] = [existing, value];
      }
    }

    const input = restaurantSearchSchema.parse(rawParams);
    const result = await searchRestaurants(auth.user, input);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
