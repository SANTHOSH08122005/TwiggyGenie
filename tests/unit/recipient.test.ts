import { describe, expect, it } from "vitest";
import type { User } from "@prisma/client";
import {
  areRecipientsEquivalent,
  assertDishAllowed,
  computeCartHash,
  resolveRecipientContext,
} from "@/server/domain/guardrails";
import { buildGenieSystemPrompt } from "@/server/agent/prompt";
import type { CartSnapshot } from "@/server/services/cart.service";

const vegDairyFreeUser = {
  id: "u-veg-dairy",
  email: "veg@example.com",
  passwordHash: null,
  name: "Meera",
  diet: "veg",
  allergens: ["dairy"],
  city: "Chennai",
  address: "Adyar, Chennai",
  lat: 13.06893,
  lng: 80.27467,
  defaultBudget: 600,
  isEvalUser: false,
  createdAt: new Date(),
  updatedAt: new Date(),
} as User;

describe("recipient-aware dietary & allergen resolution (unit)", () => {
  it("keeps account owner's diet as hard floor and unions allergens when ordering for self", () => {
    const recipient = resolveRecipientContext({
      accountUser: { diet: "veg", allergens: ["dairy"] },
      recipient: { type: "self" },
      requestedDietFilter: "nonveg",
      extraExcludeAllergens: ["peanut"],
      requireConfirmed: true,
    });

    expect(recipient.type).toBe("self");
    expect(recipient.diet).toBe("veg");
    expect(recipient.allergens).toEqual(["dairy", "peanut"]);
    expect(recipient.uses_account_profile).toBe(true);
    expect(recipient.allergies_confirmed).toBe(true);
  });

  it("allows ordering non-veg for another person ONLY when diet and allergies_confirmed are provided", () => {
    const husband = resolveRecipientContext({
      accountUser: { diet: "veg", allergens: ["dairy"] },
      recipient: {
        type: "other",
        name: "husband",
        diet: "nonveg",
        allergens: [],
        allergies_confirmed: true,
      },
      requireConfirmed: true,
    });

    expect(husband.type).toBe("other");
    expect(husband.name).toBe("husband");
    expect(husband.diet).toBe("nonveg");
    expect(husband.allergens).toEqual([]);
    expect(husband.uses_account_profile).toBe(false);
    expect(husband.allergies_confirmed).toBe(true);

    // Chicken biryani dish with dairy is allowed for husband when confirmed
    expect(() =>
      assertDishAllowed(
        {
          id: "D0001",
          name: "Chicken Biryani",
          vegType: "nonveg",
          jainFriendly: false,
          allergens: ["dairy"],
          price: 350,
        },
        husband
      )
    ).not.toThrow();

    // Same dish is strictly blocked for account owner (veg + dairy-free)
    expect(() =>
      assertDishAllowed(
        {
          id: "D0001",
          name: "Chicken Biryani",
          vegType: "nonveg",
          jainFriendly: false,
          allergens: ["dairy"],
          price: 350,
        },
        { diet: "veg", allergens: ["dairy"] }
      )
    ).toThrow(/restricted allergen|violates diet/);
  });

  it("hard-blocks unconfirmed recipient allergies or missing recipient diet on mutating actions", () => {
    expect(() =>
      resolveRecipientContext({
        accountUser: { diet: "veg", allergens: ["dairy"] },
        recipient: { type: "other", name: "husband", diet: "nonveg" },
        requireConfirmed: true,
      })
    ).toThrow(/confirm whether husband has any food allergies/i);

    expect(() =>
      resolveRecipientContext({
        accountUser: { diet: "veg", allergens: ["dairy"] },
        recipient: {
          type: "other",
          name: "husband",
          allergens: [],
          allergies_confirmed: true,
        },
        requireConfirmed: true,
      })
    ).toThrow(/specify the dietary preference/i);

    // Read-only discovery allows browsing while marking allergies_confirmed: false
    const browsing = resolveRecipientContext({
      accountUser: { diet: "veg", allergens: ["dairy"] },
      recipient: { type: "other", name: "husband", diet: "nonveg" },
      requireConfirmed: false,
    });
    expect(browsing.allergies_confirmed).toBe(false);
    expect(browsing.uses_account_profile).toBe(false);
  });

  it("enforces the recipient's OWN allergies and changes cart hash when recipient changes", () => {
    const husbandPeanut = resolveRecipientContext({
      accountUser: { diet: "veg", allergens: ["dairy"] },
      recipient: {
        type: "other",
        name: "husband",
        diet: "nonveg",
        allergens: ["peanut"],
        allergies_confirmed: true,
      },
      requireConfirmed: true,
    });

    expect(() =>
      assertDishAllowed(
        {
          id: "D0002",
          name: "Chicken Curry",
          vegType: "nonveg",
          jainFriendly: false,
          allergens: ["peanut"],
          price: 320,
        },
        husbandPeanut
      )
    ).toThrow(/peanut/);

    const base = {
      userId: "u1",
      restaurantId: "R001",
      items: [{ dishId: "D0001", quantity: 1, unitPrice: 350 }],
      subtotalInr: 350,
      deliveryFeeInr: 25,
      totalInr: 375,
    };
    const selfHash = computeCartHash(base);
    const otherHash = computeCartHash({ ...base, recipient: husbandPeanut });
    expect(otherHash).not.toBe(selfHash);
    expect(
      areRecipientsEquivalent(
        husbandPeanut,
        resolveRecipientContext({
          accountUser: { diet: "veg", allergens: ["dairy"] },
          recipient: { type: "self" },
        })
      )
    ).toBe(false);
  });

  it("injects active recipient context and clear recipient-awareness rules into Genie's system prompt", () => {
    const husband = resolveRecipientContext({
      accountUser: { diet: "veg", allergens: ["dairy"] },
      recipient: {
        type: "other",
        name: "husband",
        diet: "nonveg",
        allergens: ["shellfish"],
        allergies_confirmed: true,
      },
      requireConfirmed: true,
    });

    const cart: CartSnapshot = {
      is_empty: false,
      restaurant: {
        id: "R010",
        name: "Biryani House",
        city: "Chennai",
        is_open: true,
        distance_km: 2.1,
        travel_minutes: 10,
      },
      items: [
        {
          dish_id: "D0200",
          name: "Chicken Biryani",
          veg_type: "nonveg",
          jain_friendly: false,
          spice_level: 4,
          allergens: [],
          unit_price: 350,
          quantity: 1,
          line_total: 350,
          prep_minutes: 20,
        },
      ],
      subtotal_inr: 350,
      delivery_fee_inr: 25,
      total_inr: 375,
      estimated_eta_minutes: 30,
      eta_basis: "city_centroid_default",
      eta_is_estimate: true,
      eta_label: "Estimated delivery time (not guaranteed)",
      exceeds_high_value_threshold: false,
      exceeds_user_budget: false,
      unverified_allergens: [],
      safety_warnings: [],
      recipient: husband,
      cart_version: 1,
      has_active_confirmation: false,
    };

    const prompt = buildGenieSystemPrompt({ user: vegDairyFreeUser, cart });
    expect(prompt).toContain("Active cart recipient: OTHER — husband");
    expect(prompt).toContain("diet=nonveg");
    expect(prompt).toContain("allergens=shellfish");
    expect(prompt).toContain("NEVER claim");
    expect(prompt).toContain("Never silently assume a recipient has no allergies");
    expect(prompt).toContain("RECIPIENT_CART_CONFLICT");
  });
});
