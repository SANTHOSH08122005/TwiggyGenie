import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DomainError } from "@/server/domain/errors";
import { authenticateMcpRequest } from "@/server/mcp/context";
import { MCP_TOOL_NAMES } from "@/server/mcp/server";
import { toMcpError, toMcpSuccess } from "@/server/mcp/tools";
import {
  addToCartInputShape,
  getMenuInputShape,
  searchRestaurantsInputShape,
} from "@/lib/schemas/mcp";

describe("MCP server metadata & helpers", () => {
  it("registers the exact 8 required MCP tools in order", () => {
    expect([...MCP_TOOL_NAMES]).toEqual([
      "search_restaurants",
      "get_menu",
      "add_to_cart",
      "view_cart",
      "preview_order",
      "place_order",
      "track_order",
      "cancel_order",
    ]);
  });

  it("formats success results with both structuredContent and matching JSON text", () => {
    const payload = { ok: true, total_inr: 320 };
    const result = toMcpSuccess(payload);
    expect(result.isError).toBeUndefined();
    if (!result.isError) {
      expect(result.structuredContent).toEqual(payload);
      expect(JSON.parse(result.content[0].text)).toEqual(payload);
    }
  });

  it("formats DomainError, ZodError, and unknown errors safely with isError=true", () => {
    const domainErr = toMcpError(
      new DomainError("ALLERGEN_VIOLATION", "Contains peanut", 422, {
        dish_id: "D0010",
      })
    );
    expect(domainErr.isError).toBe(true);
    expect(JSON.parse(domainErr.content[0].text)).toEqual({
      code: "ALLERGEN_VIOLATION",
      message: "Contains peanut",
      details: { dish_id: "D0010" },
    });

    const parsed = z.object({ dish_id: z.string().regex(/^D\d{4}$/) }).safeParse({
      dish_id: "BAD",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const zodRes = toMcpError(parsed.error);
      expect(zodRes.isError).toBe(true);
      expect(JSON.parse(zodRes.content[0].text).code).toBe("VALIDATION_ERROR");
    }

    const unknownRes = toMcpError(new Error("secret stack info"));
    expect(unknownRes.isError).toBe(true);
    const unknownJson = JSON.parse(unknownRes.content[0].text);
    expect(unknownJson.code).toBe("INTERNAL_ERROR");
    expect(unknownJson.message).not.toContain("secret stack info");
  });

  it("enforces strict Bearer-only auth (rejects missing header and cookie-only requests)", async () => {
    await expect(
      authenticateMcpRequest(new Request("http://localhost:3000/mcp", { method: "POST" }))
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", httpStatus: 401 });

    await expect(
      authenticateMcpRequest(
        new Request("http://localhost:3000/mcp", {
          method: "POST",
          headers: { cookie: "twiggy_session=fake-session-cookie" },
        })
      )
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", httpStatus: 401 });

    await expect(
      authenticateMcpRequest(
        new Request("http://localhost:3000/mcp", {
          method: "POST",
          headers: { authorization: "Basic abc123" },
        })
      )
    ).rejects.toMatchObject({ code: "UNAUTHORIZED", httpStatus: 401 });
  });

  it("validates key MCP input schemas", () => {
    expect(
      z.object(searchRestaurantsInputShape).safeParse({ limit: 50 }).success
    ).toBe(false);
    expect(
      z.object(getMenuInputShape).safeParse({ restaurant_id: "BAD" }).success
    ).toBe(false);
    expect(
      z.object(getMenuInputShape).safeParse({ restaurant_id: "R001" }).success
    ).toBe(true);
    expect(
      z.object(addToCartInputShape).safeParse({ dish_id: "D0001", quantity: 0, mode: "set" })
        .success
    ).toBe(true);
    expect(
      z.object(addToCartInputShape).safeParse({ dish_id: "D0001", quantity: 99 })
        .success
    ).toBe(false);
  });
});
