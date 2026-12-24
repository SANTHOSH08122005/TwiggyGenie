import { ZodError } from "zod";
import { citySchema } from "@/lib/schemas/auth";
import {
  addToCartSchema,
  cancelOrderSchema,
  menuQuerySchema,
  placeOrderSchema,
  previewOrderSchema,
  restaurantIdSchema,
  restaurantSearchSchema,
} from "@/lib/schemas/commerce";
import { DomainError } from "@/server/domain/errors";
import {
  getRestaurantMenu,
  searchRestaurants,
} from "@/server/services/catalog.service";
import { mutateCartItem, viewCart } from "@/server/services/cart.service";
import {
  cancelOrder,
  placeOrder,
  previewOrder,
  trackOrder,
} from "@/server/services/order.service";
import type { McpRequestContext } from "@/server/mcp/context";

export type McpToolResult<T extends Record<string, unknown> = Record<string, unknown>> =
  | {
      content: [{ type: "text"; text: string }];
      structuredContent: T;
      isError?: false;
    }
  | {
      content: [{ type: "text"; text: string }];
      isError: true;
    };

export function toMcpSuccess<T extends Record<string, unknown>>(
  data: T
): McpToolResult<T> {
  return {
    content: [{ type: "text", text: JSON.stringify(data) }],
    structuredContent: data,
  };
}

export function toMcpError(err: unknown): McpToolResult<never> {
  if (err instanceof DomainError) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            code: err.code,
            message: err.message,
            ...(err.details ? { details: err.details } : {}),
          }),
        },
      ],
    };
  }

  if (err instanceof ZodError) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            code: "VALIDATION_ERROR",
            message: "Tool input validation failed.",
            details: {
              issues: err.issues.map((i) => ({
                path: i.path.join("."),
                message: i.message,
              })),
            },
          }),
        },
      ],
    };
  }

  console.error("Unhandled MCP tool error:", err);
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({
          code: "INTERNAL_ERROR",
          message: "An unexpected error occurred while executing the tool.",
        }),
      },
    ],
  };
}

async function runTool<T extends Record<string, unknown>>(
  fn: () => Promise<T>
): Promise<McpToolResult<T>> {
  try {
    const result = await fn();
    return toMcpSuccess(result);
  } catch (err) {
    return toMcpError(err);
  }
}

export function executeSearchRestaurants(
  ctx: McpRequestContext,
  args: unknown
) {
  return runTool(async () => {
    const raw = (args ?? {}) as Record<string, unknown>;
    if (typeof raw.city === "string" && raw.city.trim().length > 0) {
      citySchema.parse(raw.city);
    }
    const parsed = restaurantSearchSchema.parse({
      ...raw,
      limit: raw.limit === undefined ? 10 : Math.min(Number(raw.limit), 25),
    });
    return searchRestaurants(ctx.user, parsed);
  });
}

export function executeGetMenu(ctx: McpRequestContext, args: unknown) {
  return runTool(async () => {
    const raw = (args ?? {}) as Record<string, unknown>;
    const restaurantId = restaurantIdSchema.parse(raw.restaurant_id);
    const query = menuQuerySchema.parse({
      only_safe_for_user: raw.only_safe_for_user,
      max_price: raw.max_price,
      spice_min: raw.spice_min,
      spice_max: raw.spice_max,
      query: raw.query,
      recipient: raw.recipient,
    });
    return getRestaurantMenu(ctx.user, restaurantId, query);
  });
}

export function executeAddToCart(ctx: McpRequestContext, args: unknown) {
  return runTool(async () => {
    const parsed = addToCartSchema.parse(args ?? {});
    return mutateCartItem(ctx.user, parsed);
  });
}

export function executeViewCart(ctx: McpRequestContext) {
  return runTool(async () => {
    const cart = await viewCart(ctx.user);
    return cart as unknown as Record<string, unknown>;
  });
}

export function executePreviewOrder(ctx: McpRequestContext, args: unknown) {
  return runTool(async () => {
    const parsed = previewOrderSchema.parse(args ?? {});
    return previewOrder(ctx.user, parsed);
  });
}

export function executePlaceOrder(ctx: McpRequestContext, args: unknown) {
  return runTool(async () => {
    const parsed = placeOrderSchema.parse(args ?? {});
    return placeOrder(ctx.user, parsed);
  });
}

export function executeTrackOrder(ctx: McpRequestContext, args: unknown) {
  return runTool(async () => {
    const raw = (args ?? {}) as Record<string, unknown>;
    if (typeof raw.order_id !== "string" || !raw.order_id.trim()) {
      throw new DomainError("VALIDATION_ERROR", "order_id is required.", 400);
    }
    return trackOrder(ctx.user, raw.order_id.trim());
  });
}

export function executeCancelOrder(ctx: McpRequestContext, args: unknown) {
  return runTool(async () => {
    const raw = (args ?? {}) as Record<string, unknown>;
    if (typeof raw.order_id !== "string" || !raw.order_id.trim()) {
      throw new DomainError("VALIDATION_ERROR", "order_id is required.", 400);
    }
    const parsed = cancelOrderSchema.parse({ reason: raw.reason });
    return cancelOrder(ctx.user, raw.order_id.trim(), parsed);
  });
}
