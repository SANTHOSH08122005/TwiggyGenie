import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { searchRestaurants, getRestaurantMenu } from "@/server/services/catalog.service";
import { restaurantSearchSchema } from "@/lib/schemas/commerce";
import { mutateCartItem, viewCart } from "@/server/services/cart.service";
import { placeOrder, previewOrder, trackOrder } from "@/server/services/order.service";
import { runGenieAgentStream } from "@/server/agent/run";
import { createEvalUserAndToken } from "@/server/auth/service";
import { hashToken } from "@/server/auth/tokens";
import {
  DELETE as mcpDELETE,
  GET as mcpGET,
  POST as mcpPOST,
} from "@/app/mcp/route";
import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream } from "ai";

const hasDatabase = Boolean(process.env.DATABASE_URL);

function makeMcpBridgeFetch() {
  return async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    if (req.method === "GET") return mcpGET(req);
    if (req.method === "DELETE") return mcpDELETE(req);
    return mcpPOST(req);
  };
}

describe.skipIf(!hasDatabase)(
  "Recipient-aware dietary & allergen integration tests",
  () => {
    let chickenDishId = "";
    let chickenRestId = "";
    let vegSafeDishId = "";
    let peanutNonVegDishId = "";
    const createdUserIds: string[] = [];

    async function createVegDairyFreeUser() {
      const { token } = await createEvalUserAndToken({
        diet: "veg",
        allergens: ["dairy"],
        city: "Chennai",
        budget: 1000,
      });
      const rec = await prisma.apiToken.findUnique({
        where: { tokenHash: hashToken(token) },
        include: { user: true },
      });
      createdUserIds.push(rec!.user.id);
      return { user: rec!.user, token };
    }

    beforeAll(async () => {
      const chicken = await prisma.dish.findFirst({
        where: {
          vegType: "nonveg",
          name: { contains: "Chicken Biryani", mode: "insensitive" },
          restaurant: { city: "Chennai", isOpen: true },
        },
        include: { restaurant: true },
      });
      expect(chicken).not.toBeNull();
      chickenDishId = chicken!.id;
      chickenRestId = chicken!.restaurantId;

      const vegDish = await prisma.dish.findFirst({
        where: {
          vegType: "veg",
          NOT: { allergens: { has: "dairy" } },
          restaurant: { city: "Chennai", isOpen: true },
        },
      });
      expect(vegDish).not.toBeNull();
      vegSafeDishId = vegDish!.id;

      const peanutDish = await prisma.dish.findFirst({
        where: {
          vegType: "nonveg",
          allergens: { has: "peanut" },
          restaurant: { city: "Chennai", isOpen: true },
        },
      });
      expect(peanutDish).not.toBeNull();
      peanutNonVegDishId = peanutDish!.id;
    });

    afterEach(async () => {
      if (createdUserIds.length > 0) {
        await prisma.user
          .deleteMany({ where: { id: { in: createdUserIds.splice(0) } } })
          .catch(() => {});
      }
    });

    it("Scenario 1 & 3: veg+dairy-free user can order veg for self, and is blocked from chicken for self", async () => {
      const { user } = await createVegDairyFreeUser();

      // Ordering non-veg for self MUST fail
      await expect(
        mutateCartItem(user, {
          dish_id: chickenDishId,
          quantity: 1,
          mode: "set",
          replace_cart: false,
        })
      ).rejects.toMatchObject({ code: "DIET_VIOLATION" });

      // Ordering safe veg dish for self MUST succeed
      const added = await mutateCartItem(user, {
        dish_id: vegSafeDishId,
        quantity: 1,
        mode: "set",
        replace_cart: false,
      });
      expect(added.action).toBe("added");
      expect(added.cart.recipient.type).toBe("self");
      expect(added.cart.recipient.diet).toBe("veg");
    }, 15_000);

    it("Scenario 2, 4, 5, 6, 7: veg+dairy-free user orders chicken biryani for husband across turns, persists recipient, enforces husband's allergies, and resets after order", async () => {
      const { user } = await createVegDairyFreeUser();

      // Unconfirmed browsing warns clearly that allergies are not confirmed
      const browse = await searchRestaurants(
        user,
        restaurantSearchSchema.parse({
          city: "Chennai",
          query: "Chicken Biryani",
          open_only: true,
          sort_by: "rating",
          limit: 5,
          recipient: { type: "other", name: "husband", diet: "nonveg" },
        })
      );
      expect(browse.effective_diet).toBe("nonveg");
      expect(browse.user_diet).toBe("veg");
      expect(browse.total_found).toBeGreaterThan(0);
      expect(browse.safety_warnings.some((w) => /not been confirmed/i.test(w))).toBe(true);

      // Menu evaluation honors recipient override without modifying account profile
      const menu = await getRestaurantMenu(user, chickenRestId, {
        only_safe_for_user: false,
        recipient: {
          type: "other",
          name: "husband",
          diet: "nonveg",
          allergens: [],
          allergies_confirmed: true,
        },
      });
      const chickenRow = menu.dishes.find((d) => d.id === chickenDishId);
      expect(chickenRow?.is_allowed_for_user).toBe(true);

      // Adding for husband WITHOUT allergies_confirmed MUST be hard-blocked
      await expect(
        mutateCartItem(user, {
          dish_id: chickenDishId,
          quantity: 1,
          mode: "set",
          replace_cart: false,
          recipient: { type: "other", name: "husband", diet: "nonveg" },
        })
      ).rejects.toMatchObject({ code: "RECIPIENT_ALLERGIES_REQUIRED" });

      // Adding peanut-containing non-veg dish for peanut-allergic husband MUST be blocked
      await expect(
        mutateCartItem(user, {
          dish_id: peanutNonVegDishId,
          quantity: 1,
          mode: "set",
          replace_cart: false,
          recipient: {
            type: "other",
            name: "husband",
            diet: "nonveg",
            allergens: ["peanut"],
            allergies_confirmed: true,
          },
        })
      ).rejects.toMatchObject({ code: "ALLERGEN_VIOLATION" });

      // Confirmed husband (nonveg, no allergies) -> chicken biryani succeeds
      const added = await mutateCartItem(user, {
        dish_id: chickenDishId,
        quantity: 1,
        mode: "set",
        replace_cart: false,
        recipient: {
          type: "other",
          name: "husband",
          diet: "nonveg",
          allergens: [],
          allergies_confirmed: true,
        },
      });
      expect(added.cart.recipient).toMatchObject({
        type: "other",
        name: "husband",
        diet: "nonveg",
        allergens: [],
        allergies_confirmed: true,
      });

      // Follow-up quantity update WITHOUT repeating recipient preserves husband context
      const updated = await mutateCartItem(user, {
        dish_id: chickenDishId,
        quantity: 2,
        mode: "set",
        replace_cart: false,
      });
      expect(updated.cart.items[0].quantity).toBe(2);
      expect(updated.cart.recipient.type).toBe("other");
      expect(updated.cart.recipient.name).toBe("husband");

      // Saved account profile MUST remain strictly veg + dairy-free
      const freshOwner = await prisma.user.findUnique({ where: { id: user.id } });
      expect(freshOwner?.diet).toBe("veg");
      expect(freshOwner?.allergens).toEqual(["dairy"]);

      // Scenario 8: switching recipient back to self while chicken is in cart MUST fail safely
      await expect(
        previewOrder(user, { recipient: { type: "self" } })
      ).rejects.toMatchObject({ code: "DIET_VIOLATION" });
      await expect(
        mutateCartItem(user, {
          dish_id: chickenDishId,
          quantity: 1,
          mode: "set",
          replace_cart: false,
          recipient: { type: "self" },
        })
      ).rejects.toMatchObject({ code: "DIET_VIOLATION" });

      // Valid preview & place order for husband
      const preview = await previewOrder(user, {});
      expect(preview.recipient?.type).toBe("other");
      expect(preview.recipient?.name).toBe("husband");

      const placed = await placeOrder(user, {
        confirmation_id: preview.confirmation_id,
        confirm_high_value: preview.requires_high_value_confirmation,
      });
      expect(placed.recipient?.type).toBe("other");
      expect(placed.recipient?.name).toBe("husband");

      const tracked = await trackOrder(user, placed.order_id);
      expect(tracked.recipient?.name).toBe("husband");
      expect(tracked.recipient?.diet).toBe("nonveg");

      // After placing order, empty cart resets recipient back to self
      const afterCart = await viewCart(user);
      expect(afterCart.is_empty).toBe(true);
      expect(afterCart.recipient.type).toBe("self");
      expect(afterCart.recipient.diet).toBe("veg");
    }, 30_000);

    it("Scenario 8b: rejects switching recipient on cart when existing item conflicts with new recipient's restrictions", async () => {
      const { user } = await createVegDairyFreeUser();

      // Add peanut non-veg dish for husband with NO allergies
      await mutateCartItem(user, {
        dish_id: peanutNonVegDishId,
        quantity: 1,
        mode: "set",
        replace_cart: false,
        recipient: {
          type: "other",
          name: "husband",
          diet: "nonveg",
          allergens: [],
          allergies_confirmed: true,
        },
      });

      // Try switching to friend who IS peanut-allergic while adding another safe dish from same restaurant
      const sameRestSafe = await prisma.dish.findFirst({
        where: {
          restaurantId: (
            await prisma.dish.findUnique({ where: { id: peanutNonVegDishId } })
          )!.restaurantId,
          vegType: "veg",
          NOT: { allergens: { has: "peanut" } },
        },
      });
      expect(sameRestSafe).not.toBeNull();

      await expect(
        mutateCartItem(user, {
          dish_id: sameRestSafe!.id,
          quantity: 1,
          mode: "set",
          replace_cart: false,
          recipient: {
            type: "other",
            name: "friend",
            diet: "veg",
            allergens: ["peanut"],
            allergies_confirmed: true,
          },
        })
      ).rejects.toMatchObject({ code: "RECIPIENT_CART_CONFLICT" });
    }, 20_000);

    it("Scenario 5b: Genie agent receives recipient-aware system prompt and searches Chicken Biryani via /mcp with recipient override", async () => {
      const { user, token } = await createVegDairyFreeUser();
      let capturedSystem = "";

      const mockModel = new MockLanguageModelV4({
        doStream: async (options) => {
          const sysMsg = options.prompt.find((m) => m.role === "system");
          capturedSystem = sysMsg ? String(sysMsg.content) : "";
          const hasToolResult = options.prompt.some((m) => m.role === "tool");

          if (!hasToolResult) {
            return {
              stream: simulateReadableStream({
                chunks: [
                  {
                    type: "tool-call",
                    toolCallId: "tc-rec-1",
                    toolName: "search_restaurants",
                    input: JSON.stringify({
                      query: "Chicken Biryani",
                      city: "Chennai",
                      recipient: {
                        type: "other",
                        name: "husband",
                        diet: "nonveg",
                        allergens: [],
                        allergies_confirmed: true,
                      },
                    }),
                  },
                  {
                    type: "finish",
                    finishReason: { unified: "tool-calls", raw: "tool_calls" },
                    usage: {
                      inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
                      outputTokens: { total: 10, text: 0, reasoning: 0 },
                    },
                  },
                ],
              }),
            };
          }

          return {
            stream: simulateReadableStream({
              chunks: [
                { type: "text-start", id: "t1" },
                {
                  type: "text-delta",
                  id: "t1",
                  delta: "Found Chicken Biryani options in Chennai for your husband (non-veg, no allergies confirmed).",
                },
                { type: "text-end", id: "t1" },
                {
                  type: "finish",
                  finishReason: { unified: "stop", raw: "stop" },
                  usage: {
                    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
                    outputTokens: { total: 10, text: 10, reasoning: 0 },
                  },
                },
              ],
            }),
          };
        },
      });

      const agent = await runGenieAgentStream({
        user,
        bearerToken: token,
        mcpUrl: "http://localhost:3000/mcp",
        customFetch: makeMcpBridgeFetch(),
        modelOverride: mockModel,
        messages: [
          { role: "user", content: "Chicken biryani" },
          { role: "assistant", content: "Are you ordering for yourself or someone else?" },
          { role: "user", content: "My husband, non-veg, no allergies." },
        ],
      });

      const text = await agent.stream.text;
      await agent.cleanup();

      expect(capturedSystem).toContain("RECIPIENT-AWARE DIET & ALLERGEN SAFETY");
      expect(text).toContain("husband");
      const searchLog = agent.getToolLogs().find((l) => l.toolName === "search_restaurants");
      expect(searchLog).toBeDefined();
      expect(searchLog?.isError).toBe(false);
      expect(searchLog?.outputSummary).not.toMatch(/^Found 0 /);
    }, 20_000);
  }
);
