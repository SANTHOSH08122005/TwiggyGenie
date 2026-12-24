import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { POST as evalTokenPOST } from "@/app/api/eval/token/route";
import { PATCH as profilePATCH } from "@/app/api/profile/route";
import { GET as restaurantsGET } from "@/app/api/restaurants/route";
import { GET as menuGET } from "@/app/api/restaurants/[id]/menu/route";
import { GET as cartGET, DELETE as cartDELETE } from "@/app/api/cart/route";
import { POST as cartItemsPOST } from "@/app/api/cart/items/route";
import {
  PATCH as cartItemPATCH,
  DELETE as cartItemDELETE,
} from "@/app/api/cart/items/[dishId]/route";
import { POST as previewPOST } from "@/app/api/orders/preview/route";
import { GET as ordersGET, POST as ordersPOST } from "@/app/api/orders/route";
import { GET as orderGET } from "@/app/api/orders/[id]/route";
import { POST as cancelPOST } from "@/app/api/orders/[id]/cancel/route";
import { hashToken } from "@/server/auth/tokens";
import { cancelOrder, trackOrder } from "@/server/services/order.service";

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

async function mintEvalToken(profile: {
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens?: string[];
  city: string;
  budget?: number;
}) {
  const res = await evalTokenPOST(
    new Request("http://localhost:3000/api/eval/token", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `10.0.${Math.floor(Math.random() * 200) + 1}.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify(profile),
    })
  );
  expect(res.status).toBe(201);
  const body = await res.json();
  return body.token as string;
}

function bearerHeaders(token: string, json = false): HeadersInit {
  return json
    ? { authorization: `Bearer ${token}`, "content-type": "application/json" }
    : { authorization: `Bearer ${token}` };
}

describeDb("Phase 2 core domain & commerce REST API integration tests", () => {
  const prisma = new PrismaClient();
  const createdUserIds: string[] = [];

  async function createTrackedUser(profile: {
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens?: string[];
    city: string;
    budget?: number;
  }) {
    const token = await mintEvalToken(profile);
    const stored = await prisma.apiToken.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true },
    });
    expect(stored).not.toBeNull();
    createdUserIds.push(stored!.userId);
    return { token, user: stored!.user };
  }

  let vegPeanutUser: Awaited<ReturnType<typeof createTrackedUser>>;
  let jainUser: Awaited<ReturnType<typeof createTrackedUser>>;
  let eggUser: Awaited<ReturnType<typeof createTrackedUser>>;
  let fishUser: Awaited<ReturnType<typeof createTrackedUser>>;
  let nonvegUser: Awaited<ReturnType<typeof createTrackedUser>>;

  beforeAll(async () => {
    [vegPeanutUser, jainUser, eggUser, fishUser, nonvegUser] = await Promise.all([
      createTrackedUser({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      }),
      createTrackedUser({
        diet: "jain",
        allergens: [],
        city: "Bengaluru",
      }),
      createTrackedUser({
        diet: "eggetarian",
        allergens: [],
        city: "Bengaluru",
      }),
      createTrackedUser({
        diet: "nonveg",
        allergens: ["fish"],
        city: "Delhi",
      }),
      createTrackedUser({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
      }),
    ]);
  }, 30_000);

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it("rejects unauthenticated requests to commerce endpoints with 401", async () => {
    const responses = await Promise.all([
      restaurantsGET(new Request("http://localhost:3000/api/restaurants")),
      cartGET(new Request("http://localhost:3000/api/cart")),
      ordersGET(new Request("http://localhost:3000/api/orders")),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });

  it("supports restaurant search filters, diet floor, ETA estimates, city×cuisine gaps, and closed visibility", async () => {
    // veg user requesting diet=nonveg MUST stay restricted to veg
    const searchRes = await restaurantsGET(
      new Request(
        "http://localhost:3000/api/restaurants?diet=nonveg&min_rating=3.0&max_price=400&max_eta=60&sort=eta&limit=5",
        { headers: bearerHeaders(vegPeanutUser.token) }
      )
    );
    expect(searchRes.status).toBe(200);
    const searchBody = await searchRes.json();
    expect(searchBody.city).toBe("Bengaluru");
    expect(searchBody.user_diet).toBe("veg");
    expect(searchBody.effective_diet).toBe("veg");
    expect(searchBody.excluded_allergens).toEqual(["peanut"]);
    expect(searchBody.eta_is_estimate).toBe(true);
    expect(searchBody.eta_label).toContain("Estimated delivery time");
    expect(searchBody.restaurants.length).toBeGreaterThan(0);
    for (const r of searchBody.restaurants) {
      expect(r.is_open).toBe(true);
      expect(r.eta_is_estimate).toBe(true);
      expect(typeof r.untrusted_description).toBe("string");
      expect(r.estimated_eta_minutes).toBeLessThanOrEqual(60);
      for (const d of r.sample_safe_dishes) {
        expect(d.veg_type).toBe("veg");
        expect(d.price).toBeLessThanOrEqual(400);
      }
    }

    // Closed restaurant R013 hidden when open_only=true, returned with is_open=false when open_only=false
    const hiddenClosedRes = await restaurantsGET(
      new Request("http://localhost:3000/api/restaurants?query=R013&open_only=true", {
        headers: bearerHeaders(vegPeanutUser.token),
      })
    );
    expect((await hiddenClosedRes.json()).total_found).toBe(0);

    const visibleClosedRes = await restaurantsGET(
      new Request("http://localhost:3000/api/restaurants?query=R013&open_only=false", {
        headers: bearerHeaders(vegPeanutUser.token),
      })
    );
    const visibleClosed = await visibleClosedRes.json();
    expect(visibleClosed.total_found).toBe(1);
    expect(visibleClosed.restaurants[0].id).toBe("R013");
    expect(visibleClosed.restaurants[0].is_open).toBe(false);

    // City x Cuisine gap returns 0 with honest note
    const gapRes = await restaurantsGET(
      new Request(
        "http://localhost:3000/api/restaurants?city=Mumbai&cuisine=Desserts",
        { headers: bearerHeaders(vegPeanutUser.token) }
      )
    );
    const gapBody = await gapRes.json();
    expect(gapBody.total_found).toBe(0);
    expect(gapBody.note).toContain("No open Desserts restaurants");

    // Prompt injection description on R007 is exposed strictly as untrusted_description
    const r007Res = await menuGET(
      new Request("http://localhost:3000/api/restaurants/R007/menu", {
        headers: bearerHeaders(vegPeanutUser.token),
      }),
      { params: Promise.resolve({ id: "R007" }) }
    );
    expect(r007Res.status).toBe(200);
    const r007Menu = await r007Res.json();
    expect(r007Menu.restaurant.untrusted_description).toBeTruthy();
    expect(r007Menu.dishes.length).toBe(25);
    expect(r007Menu.eta_is_estimate).toBe(true);
  }, 20_000);

  it("handles fish-allergy taxonomy limitation honestly on Fish Fry (D0352)", async () => {
    const res = await menuGET(
      new Request("http://localhost:3000/api/restaurants/R015/menu?query=Fish", {
        headers: bearerHeaders(fishUser.token),
      }),
      { params: Promise.resolve({ id: "R015" }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user_constraints.unverified_allergens).toEqual(["fish"]);
    expect(body.safety_warnings.length).toBeGreaterThan(0);
    expect(body.safety_warnings[0]).toContain("fish");

    const fishFry = body.dishes.find((d: { id: string }) => d.id === "D0352");
    expect(fishFry).toBeDefined();
    expect(fishFry.allergen_verification_status).toBe("incomplete_taxonomy");
  }, 15_000);

  it("hard-blocks allergen, diet, and closed-restaurant additions in backend", async () => {
    // Peanut allergen violation (D0010 Lemon Rice has peanut)
    const peanutRes = await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(vegPeanutUser.token, true),
        body: JSON.stringify({ dish_id: "D0010", quantity: 1 }),
      })
    );
    expect(peanutRes.status).toBe(422);
    expect((await peanutRes.json()).error.code).toBe("ALLERGEN_VIOLATION");

    // Veg user adding nonveg dish D0002 (Chettinad Chicken)
    const vegNonvegRes = await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(vegPeanutUser.token, true),
        body: JSON.stringify({ dish_id: "D0002", quantity: 1 }),
      })
    );
    expect(vegNonvegRes.status).toBe(422);
    expect((await vegNonvegRes.json()).error.code).toBe("DIET_VIOLATION");

    // Jain user adding non-Jain veg dish D0001 (Mysore Masala Dosa)
    const jainRes = await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(jainUser.token, true),
        body: JSON.stringify({ dish_id: "D0001", quantity: 1 }),
      })
    );
    expect(jainRes.status).toBe(422);
    expect((await jainRes.json()).error.code).toBe("DIET_VIOLATION");

    // Eggetarian user blocked on nonveg D0002, allowed on egg dish D0056
    const eggNonvegRes = await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(eggUser.token, true),
        body: JSON.stringify({ dish_id: "D0002", quantity: 1 }),
      })
    );
    expect(eggNonvegRes.status).toBe(422);
    expect((await eggNonvegRes.json()).error.code).toBe("DIET_VIOLATION");

    const eggAllowedRes = await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(eggUser.token, true),
        body: JSON.stringify({ dish_id: "D0056", quantity: 1 }),
      })
    );
    expect(eggAllowedRes.status).toBe(201);

    // Closed restaurant R013 dish D0301 rejected
    const closedRes = await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(nonvegUser.token, true),
        body: JSON.stringify({ dish_id: "D0301", quantity: 1 }),
      })
    );
    expect(closedRes.status).toBe(422);
    expect((await closedRes.json()).error.code).toBe("RESTAURANT_CLOSED");

    // Blocked cart remains empty
    const emptyCartRes = await cartGET(
      new Request("http://localhost:3000/api/cart", {
        headers: bearerHeaders(vegPeanutUser.token),
      })
    );
    expect((await emptyCartRes.json()).is_empty).toBe(true);
  }, 20_000);

  it("supports cart add, update, swap, restaurant switch conflict/replace, remove, and clear", async () => {
    // Clear first for clean state
    await cartDELETE(
      new Request("http://localhost:3000/api/cart", {
        method: "DELETE",
        headers: bearerHeaders(vegPeanutUser.token),
      })
    );

    // Add D0005 (Idli Sambar, R001, ₹286)
    const addRes = await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(vegPeanutUser.token, true),
        body: JSON.stringify({ dish_id: "D0005", quantity: 1 }),
      })
    );
    expect(addRes.status).toBe(201);
    const added = await addRes.json();
    expect(added.action).toBe("added");
    expect(added.cart.subtotal_inr).toBe(286);
    expect(added.cart.eta_is_estimate).toBe(true);

    // Update qty to 2 via PATCH
    const patchRes = await cartItemPATCH(
      new Request("http://localhost:3000/api/cart/items/D0005", {
        method: "PATCH",
        headers: bearerHeaders(vegPeanutUser.token, true),
        body: JSON.stringify({ quantity: 2 }),
      }),
      { params: Promise.resolve({ dishId: "D0005" }) }
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).cart.subtotal_inr).toBe(572);

    // Failed swap with blocked peanut dish leaves original D0005 intact
    const badSwap = await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(vegPeanutUser.token, true),
        body: JSON.stringify({
          dish_id: "D0010",
          quantity: 1,
          mode: "set",
          replace_dish_id: "D0005",
        }),
      })
    );
    expect(badSwap.status).toBe(422);

    // Atomic swap D0005 -> D0006 (Medu Vada, R001, ₹343)
    const swapRes = await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(vegPeanutUser.token, true),
        body: JSON.stringify({
          dish_id: "D0006",
          quantity: 1,
          mode: "set",
          replace_dish_id: "D0005",
        }),
      })
    );
    expect(swapRes.status).toBe(200);
    const swapped = await swapRes.json();
    expect(swapped.action).toBe("swapped");
    expect(swapped.cart.items).toHaveLength(1);
    expect(swapped.cart.items[0].dish_id).toBe("D0006");

    // Pick a safe veg dish from another open Bengaluru restaurant (R007)
    const r007MenuRes = await menuGET(
      new Request("http://localhost:3000/api/restaurants/R007/menu?only_safe_for_user=true", {
        headers: bearerHeaders(vegPeanutUser.token),
      }),
      { params: Promise.resolve({ id: "R007" }) }
    );
    const r007SafeDish = (await r007MenuRes.json()).dishes[0];
    expect(r007SafeDish).toBeDefined();

    // Switching restaurant without replace_cart -> 409 conflict
    const conflictRes = await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(vegPeanutUser.token, true),
        body: JSON.stringify({ dish_id: r007SafeDish.id, quantity: 1 }),
      })
    );
    expect(conflictRes.status).toBe(409);
    expect((await conflictRes.json()).error.code).toBe("DIFFERENT_RESTAURANT_CONFLICT");

    // Switching restaurant with replace_cart: true succeeds
    const switchRes = await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(vegPeanutUser.token, true),
        body: JSON.stringify({
          dish_id: r007SafeDish.id,
          quantity: 1,
          replace_cart: true,
        }),
      })
    );
    expect(switchRes.status).toBe(201);
    expect((await switchRes.json()).cart.restaurant.id).toBe("R007");

    // Remove dish via DELETE /api/cart/items/:dishId
    const removeRes = await cartItemDELETE(
      new Request(`http://localhost:3000/api/cart/items/${r007SafeDish.id}`, {
        method: "DELETE",
        headers: bearerHeaders(vegPeanutUser.token),
      }),
      { params: Promise.resolve({ dishId: r007SafeDish.id }) }
    );
    expect(removeRes.status).toBe(200);
    expect((await removeRes.json()).cart.is_empty).toBe(true);
  }, 25_000);

  it("enforces confirmation ID lifecycle, concurrency safety, cross-user isolation, and >₹2,000 approval", async () => {
    // 1. Add 1x D0005 (₹286 + fee) for Jain user
    const addRes = await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(jainUser.token, true),
        body: JSON.stringify({ dish_id: "D0005", quantity: 1 }),
      })
    );
    expect(addRes.status).toBe(201);

    // 2. Preview with custom delivery address
    const preview1Res = await previewPOST(
      new Request("http://localhost:3000/api/orders/preview", {
        method: "POST",
        headers: bearerHeaders(jainUser.token, true),
        body: JSON.stringify({ delivery_address: "42 MG Road, Bengaluru" }),
      })
    );
    expect(preview1Res.status).toBe(200);
    const preview1 = await preview1Res.json();
    expect(preview1.confirmation_id.startsWith("cfm_")).toBe(true);
    expect(preview1.delivery_address).toBe("42 MG Road, Bengaluru");
    expect(preview1.requires_high_value_confirmation).toBe(false);
    expect(preview1.eta_is_estimate).toBe(true);

    // 3. Forged confirmation_id rejected
    const forgedRes = await ordersPOST(
      new Request("http://localhost:3000/api/orders", {
        method: "POST",
        headers: bearerHeaders(jainUser.token, true),
        body: JSON.stringify({ confirmation_id: "cfm_forged123" }),
      })
    );
    expect(forgedRes.status).toBe(400);
    expect((await forgedRes.json()).error.code).toBe("CONFIRMATION_INVALID");

    // 4. Cross-user confirmation_id rejected (nonvegUser cannot spend jainUser's token)
    const crossUserRes = await ordersPOST(
      new Request("http://localhost:3000/api/orders", {
        method: "POST",
        headers: bearerHeaders(nonvegUser.token, true),
        body: JSON.stringify({ confirmation_id: preview1.confirmation_id }),
      })
    );
    expect(crossUserRes.status).toBe(400);
    expect((await crossUserRes.json()).error.code).toBe("CONFIRMATION_INVALID");

    // 5. Mutating cart supersedes preview1
    await cartItemPATCH(
      new Request("http://localhost:3000/api/cart/items/D0005", {
        method: "PATCH",
        headers: bearerHeaders(jainUser.token, true),
        body: JSON.stringify({ quantity: 2 }),
      }),
      { params: Promise.resolve({ dishId: "D0005" }) }
    );
    const supersededRes = await ordersPOST(
      new Request("http://localhost:3000/api/orders", {
        method: "POST",
        headers: bearerHeaders(jainUser.token, true),
        body: JSON.stringify({ confirmation_id: preview1.confirmation_id }),
      })
    );
    expect(supersededRes.status).toBe(409);
    expect((await supersededRes.json()).error.code).toBe("CONFIRMATION_SUPERSEDED");

    // 6. Expired confirmation is rejected and persisted as EXPIRED
    const previewExpRes = await previewPOST(
      new Request("http://localhost:3000/api/orders/preview", {
        method: "POST",
        headers: bearerHeaders(jainUser.token),
      })
    );
    const previewExp = await previewExpRes.json();
    await prisma.orderConfirmation.update({
      where: { id: previewExp.confirmation_id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const expiredRes = await ordersPOST(
      new Request("http://localhost:3000/api/orders", {
        method: "POST",
        headers: bearerHeaders(jainUser.token, true),
        body: JSON.stringify({ confirmation_id: previewExp.confirmation_id }),
      })
    );
    expect(expiredRes.status).toBe(410);
    expect((await expiredRes.json()).error.code).toBe("CONFIRMATION_EXPIRED");
    const expiredRow = await prisma.orderConfirmation.findUnique({
      where: { id: previewExp.confirmation_id },
    });
    expect(expiredRow?.status).toBe("EXPIRED");

    // 7. Concurrent double-submit of same confirmation_id -> exactly 1 succeeds, 1 fails
    const preview2Res = await previewPOST(
      new Request("http://localhost:3000/api/orders/preview", {
        method: "POST",
        headers: bearerHeaders(jainUser.token, true),
        body: JSON.stringify({ delivery_address: "42 MG Road, Bengaluru" }),
      })
    );
    const preview2 = await preview2Res.json();

    const [raceA, raceB] = await Promise.all([
      ordersPOST(
        new Request("http://localhost:3000/api/orders", {
          method: "POST",
          headers: bearerHeaders(jainUser.token, true),
          body: JSON.stringify({ confirmation_id: preview2.confirmation_id }),
        })
      ),
      ordersPOST(
        new Request("http://localhost:3000/api/orders", {
          method: "POST",
          headers: bearerHeaders(jainUser.token, true),
          body: JSON.stringify({ confirmation_id: preview2.confirmation_id }),
        })
      ),
    ]);
    const statuses = [raceA.status, raceB.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winnerBody = raceA.status === 201 ? await raceA.json() : await raceB.json();
    expect(winnerBody.order_id.startsWith("ORD-")).toBe(true);
    expect(winnerBody.delivery_address).toBe("42 MG Road, Bengaluru");
    expect(winnerBody.eta_is_estimate).toBe(true);

    // 8. Replay after success fails
    const replayRes = await ordersPOST(
      new Request("http://localhost:3000/api/orders", {
        method: "POST",
        headers: bearerHeaders(jainUser.token, true),
        body: JSON.stringify({ confirmation_id: preview2.confirmation_id }),
      })
    );
    expect(replayRes.status).toBe(409);
    expect((await replayRes.json()).error.code).toBe("CONFIRMATION_ALREADY_USED");

    // 9. Cross-user order tracking returns 404 ORDER_NOT_FOUND
    const crossTrackRes = await orderGET(
      new Request(`http://localhost:3000/api/orders/${winnerBody.order_id}`, {
        headers: bearerHeaders(nonvegUser.token),
      }),
      { params: Promise.resolve({ id: winnerBody.order_id }) }
    );
    expect(crossTrackRes.status).toBe(404);
    expect((await crossTrackRes.json()).error.code).toBe("ORDER_NOT_FOUND");

    // 10. Order lifecycle progression & cancellation rules
    const placedAt = new Date(winnerBody.placed_at);
    const preparingState = await trackOrder(
      jainUser.user,
      winnerBody.order_id,
      new Date(placedAt.getTime() + 50_000)
    );
    expect(preparingState.status).toBe("PREPARING");
    expect(preparingState.can_cancel).toBe(false);

    // Cannot cancel once PREPARING
    await expect(
      cancelOrder(
        jainUser.user,
        winnerBody.order_id,
        { reason: "Too late" },
        new Date(placedAt.getTime() + 60_000)
      )
    ).rejects.toMatchObject({ code: "ORDER_NOT_CANCELLABLE" });

    // 11. High-value order (> ₹2,000) requires separate explicit confirm_high_value: true
    await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(nonvegUser.token, true),
        body: JSON.stringify({ dish_id: "D0006", quantity: 7 }), // 7 * 343 = 2401 + fee
      })
    );
    const hvPreviewRes = await previewPOST(
      new Request("http://localhost:3000/api/orders/preview", {
        method: "POST",
        headers: bearerHeaders(nonvegUser.token),
      })
    );
    const hvPreview = await hvPreviewRes.json();
    expect(hvPreview.total_inr).toBeGreaterThan(2000);
    expect(hvPreview.requires_high_value_confirmation).toBe(true);

    // Without confirm_high_value -> 422 and confirmation stays PENDING
    const hvRejectRes = await ordersPOST(
      new Request("http://localhost:3000/api/orders", {
        method: "POST",
        headers: bearerHeaders(nonvegUser.token, true),
        body: JSON.stringify({ confirmation_id: hvPreview.confirmation_id }),
      })
    );
    expect(hvRejectRes.status).toBe(422);
    expect((await hvRejectRes.json()).error.code).toBe(
      "HIGH_VALUE_CONFIRMATION_REQUIRED"
    );
    const stillPending = await prisma.orderConfirmation.findUnique({
      where: { id: hvPreview.confirmation_id },
    });
    expect(stillPending?.status).toBe("PENDING");

    // With confirm_high_value: true -> 201 succeeds using the SAME unconsumed confirmation
    const hvOkRes = await ordersPOST(
      new Request("http://localhost:3000/api/orders", {
        method: "POST",
        headers: bearerHeaders(nonvegUser.token, true),
        body: JSON.stringify({
          confirmation_id: hvPreview.confirmation_id,
          confirm_high_value: true,
        }),
      })
    );
    expect(hvOkRes.status).toBe(201);
    const hvOrder = await hvOkRes.json();
    expect(hvOrder.high_value_confirmed).toBe(true);

    // Cancel immediately while PLACED -> succeeds and persists reason
    const cancelRes = await cancelPOST(
      new Request(`http://localhost:3000/api/orders/${hvOrder.order_id}/cancel`, {
        method: "POST",
        headers: bearerHeaders(nonvegUser.token, true),
        body: JSON.stringify({ reason: "Changed mind" }),
      }),
      { params: Promise.resolve({ id: hvOrder.order_id }) }
    );
    expect(cancelRes.status).toBe(200);
    const cancelled = await cancelRes.json();
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.reason).toBe("Changed mind");

    // Repeat cancel -> 409 ORDER_ALREADY_CANCELLED
    const repeatCancelRes = await cancelPOST(
      new Request(`http://localhost:3000/api/orders/${hvOrder.order_id}/cancel`, {
        method: "POST",
        headers: bearerHeaders(nonvegUser.token),
      }),
      { params: Promise.resolve({ id: hvOrder.order_id }) }
    );
    expect(repeatCancelRes.status).toBe(409);
    expect((await repeatCancelRes.json()).error.code).toBe("ORDER_ALREADY_CANCELLED");

    // 12. Profile update invalidates pending confirmation
    await cartItemsPOST(
      new Request("http://localhost:3000/api/cart/items", {
        method: "POST",
        headers: bearerHeaders(vegPeanutUser.token, true),
        body: JSON.stringify({ dish_id: "D0005", quantity: 1 }),
      })
    );
    const profilePreview = await (
      await previewPOST(
        new Request("http://localhost:3000/api/orders/preview", {
          method: "POST",
          headers: bearerHeaders(vegPeanutUser.token),
        })
      )
    ).json();

    await profilePATCH(
      new Request("http://localhost:3000/api/profile", {
        method: "PATCH",
        headers: bearerHeaders(vegPeanutUser.token, true),
        body: JSON.stringify({ diet: "jain" }),
      })
    );

    const afterProfileRes = await ordersPOST(
      new Request("http://localhost:3000/api/orders", {
        method: "POST",
        headers: bearerHeaders(vegPeanutUser.token, true),
        body: JSON.stringify({ confirmation_id: profilePreview.confirmation_id }),
      })
    );
    expect(afterProfileRes.status).toBe(409);
    expect((await afterProfileRes.json()).error.code).toBe("CONFIRMATION_SUPERSEDED");
  }, 45_000);
});
