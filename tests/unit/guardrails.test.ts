import { describe, expect, it } from "vitest";
import { DATASET_ALLERGENS, type Diet, type VegType } from "@/lib/constants";
import { DomainError } from "@/server/domain/errors";
import {
  assertDishAllowed,
  assertHighValueConfirmed,
  assertRestaurantOpen,
  computeCartHash,
  evaluateDishForUser,
  getSafetyWarningsForUser,
  isDishAllowedByDiet,
  requiresHighValueConfirmation,
  resolveEffectiveAllergens,
  resolveEffectiveDiet,
} from "@/server/domain/guardrails";

describe("diet enforcement matrix", () => {
  const cases: Array<{
    diet: Diet;
    vegType: VegType;
    jainFriendly: boolean;
    expected: boolean;
  }> = [
    // veg
    { diet: "veg", vegType: "veg", jainFriendly: true, expected: true },
    { diet: "veg", vegType: "veg", jainFriendly: false, expected: true },
    { diet: "veg", vegType: "egg", jainFriendly: false, expected: false },
    { diet: "veg", vegType: "nonveg", jainFriendly: false, expected: false },
    // jain
    { diet: "jain", vegType: "veg", jainFriendly: true, expected: true },
    { diet: "jain", vegType: "veg", jainFriendly: false, expected: false },
    { diet: "jain", vegType: "egg", jainFriendly: true, expected: false },
    { diet: "jain", vegType: "nonveg", jainFriendly: true, expected: false },
    // eggetarian
    { diet: "eggetarian", vegType: "veg", jainFriendly: false, expected: true },
    { diet: "eggetarian", vegType: "egg", jainFriendly: false, expected: true },
    { diet: "eggetarian", vegType: "nonveg", jainFriendly: false, expected: false },
    // nonveg
    { diet: "nonveg", vegType: "veg", jainFriendly: false, expected: true },
    { diet: "nonveg", vegType: "egg", jainFriendly: false, expected: true },
    { diet: "nonveg", vegType: "nonveg", jainFriendly: false, expected: true },
  ];

  it.each(cases)(
    "diet=$diet, vegType=$vegType, jainFriendly=$jainFriendly -> $expected",
    ({ diet, vegType, jainFriendly, expected }) => {
      expect(isDishAllowedByDiet(diet, vegType, jainFriendly)).toBe(expected);
    }
  );

  it("never lets requested diet loosen profile diet", () => {
    expect(resolveEffectiveDiet("veg", "nonveg")).toBe("veg");
    expect(resolveEffectiveDiet("jain", "veg")).toBe("jain");
    expect(resolveEffectiveDiet("jain", "nonveg")).toBe("jain");
    expect(resolveEffectiveDiet("eggetarian", "nonveg")).toBe("eggetarian");
    // Narrowing IS allowed
    expect(resolveEffectiveDiet("nonveg", "veg")).toBe("veg");
    expect(resolveEffectiveDiet("nonveg", "jain")).toBe("jain");
    expect(resolveEffectiveDiet("eggetarian", "veg")).toBe("veg");
    expect(resolveEffectiveDiet("veg", "jain")).toBe("jain");
  });
});

describe("allergen guardrails & fish taxonomy limitation", () => {
  it.each(DATASET_ALLERGENS)("blocks dish containing %s allergen", (allergen) => {
    expect(() =>
      assertDishAllowed(
        {
          id: "D9999",
          name: "Test Dish",
          vegType: "veg",
          jainFriendly: true,
          allergens: [allergen],
          price: 200,
        },
        { diet: "nonveg", allergens: [allergen] }
      )
    ).toThrowError(DomainError);

    try {
      assertDishAllowed(
        {
          id: "D9999",
          name: "Test Dish",
          vegType: "veg",
          jainFriendly: true,
          allergens: [allergen],
          price: 200,
        },
        { diet: "nonveg", allergens: [allergen] }
      );
    } catch (err) {
      expect(err).toBeInstanceOf(DomainError);
      expect((err as DomainError).code).toBe("ALLERGEN_VIOLATION");
    }
  });

  it("unions extra exclude allergens with profile allergens without dropping any", () => {
    expect(resolveEffectiveAllergens(["peanut"], ["dairy", "PEANUTS"])).toEqual([
      "dairy",
      "peanut",
    ]);
  });

  it("flags fish allergy as incomplete_taxonomy with explicit safety warning", () => {
    const evalResult = evaluateDishForUser({
      dish: { vegType: "nonveg", jainFriendly: false, allergens: [] },
      userDiet: "nonveg",
      userAllergens: ["fish"],
    });
    expect(evalResult.unverified_allergens).toEqual(["fish"]);
    expect(evalResult.allergen_verification_status).toBe("incomplete_taxonomy");

    const warnings = getSafetyWarningsForUser(["fish"]);
    expect(warnings.unverified_allergens).toEqual(["fish"]);
    expect(warnings.safety_warnings.length).toBe(1);
    expect(warnings.safety_warnings[0]).toContain("fish");
    expect(warnings.safety_warnings[0]).toContain("does NOT prove");
  });

  it("blocks closed restaurants", () => {
    try {
      assertRestaurantOpen({ id: "R013", name: "Spice Junction 13", isOpen: false });
      expect.unreachable("Should have thrown");
    } catch (err) {
      expect((err as DomainError).code).toBe("RESTAURANT_CLOSED");
    }
  });
});

describe("high-value confirmation & cart hash", () => {
  it("enforces separate confirmation strictly above ₹2,000", () => {
    expect(requiresHighValueConfirmation(2000)).toBe(false);
    expect(requiresHighValueConfirmation(2001)).toBe(true);
    expect(() => assertHighValueConfirmed(2000, false)).not.toThrow();
    expect(() => assertHighValueConfirmed(2001, true)).not.toThrow();
    expect(() => assertHighValueConfirmed(2001, false)).toThrowError(DomainError);

    try {
      assertHighValueConfirmed(2450, false);
    } catch (err) {
      expect((err as DomainError).code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
      expect((err as DomainError).message).toContain("confirm_high_value: true");
    }
  });

  it("computes deterministic cart hash independent of item order", () => {
    const base = {
      userId: "u1",
      restaurantId: "R001",
      subtotalInr: 629,
      deliveryFeeInr: 40,
      totalInr: 669,
    };
    const hashA = computeCartHash({
      ...base,
      items: [
        { dishId: "D0001", quantity: 1, unitPrice: 343 },
        { dishId: "D0005", quantity: 1, unitPrice: 286 },
      ],
    });
    const hashB = computeCartHash({
      ...base,
      items: [
        { dishId: "D0005", quantity: 1, unitPrice: 286 },
        { dishId: "D0001", quantity: 1, unitPrice: 343 },
      ],
    });
    const hashChangedPrice = computeCartHash({
      ...base,
      subtotalInr: 630,
      totalInr: 670,
      items: [
        { dishId: "D0001", quantity: 1, unitPrice: 344 },
        { dishId: "D0005", quantity: 1, unitPrice: 286 },
      ],
    });

    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(hashChangedPrice);
  });
});
