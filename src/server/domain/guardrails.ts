import crypto from "node:crypto";
import {
  HIGH_VALUE_ORDER_THRESHOLD_INR,
  buildAllergenSafetyWarnings,
  getUnverifiedAllergens,
  normalizeAllergens,
  type Diet,
  type VegType,
} from "@/lib/constants";
import { DomainError } from "@/server/domain/errors";

export type AllergenVerificationStatus =
  | "verified_by_dataset"
  | "incomplete_taxonomy";

export interface GuardrailDish {
  id: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: readonly string[];
  price: number;
}

export interface GuardrailUser {
  diet: Diet;
  allergens: readonly string[];
}

export interface DishEvaluation {
  allowed: boolean;
  diet_blocked: boolean;
  blocked_allergens: string[];
  blocked_reasons: string[];
  unverified_allergens: string[];
  allergen_verification_status: AllergenVerificationStatus;
}

/**
 * Returns the strictest diet between the user's profile diet and an optional
 * requested filter diet. Callers can narrow their diet (e.g. nonveg -> veg)
 * but can NEVER loosen their profile diet (e.g. veg -> nonveg stays veg).
 */
export function resolveEffectiveDiet(
  profileDiet: Diet,
  requestedDiet?: Diet
): Diet {
  if (!requestedDiet) return profileDiet;
  if (profileDiet === "jain" || requestedDiet === "jain") return "jain";
  if (profileDiet === "veg" || requestedDiet === "veg") return "veg";
  if (profileDiet === "eggetarian" || requestedDiet === "eggetarian") {
    return "eggetarian";
  }
  return "nonveg";
}

/**
 * Always unions extra requested exclusions with the user's profile allergens.
 * Callers can never drop a profile allergen.
 */
export function resolveEffectiveAllergens(
  profileAllergens: readonly string[],
  extraExcludeAllergens: readonly string[] = []
): string[] {
  return normalizeAllergens([...profileAllergens, ...extraExcludeAllergens]);
}

/**
 * Backend diet enforcement matrix (ARCHITECTURE.md Section 10):
 * - veg:        veg only
 * - jain:       veg AND jain_friendly = true
 * - eggetarian: veg, egg
 * - nonveg:     veg, egg, nonveg
 */
export function isDishAllowedByDiet(
  diet: Diet,
  vegType: VegType,
  jainFriendly: boolean
): boolean {
  switch (diet) {
    case "veg":
      return vegType === "veg";
    case "jain":
      return vegType === "veg" && jainFriendly === true;
    case "eggetarian":
      return vegType === "veg" || vegType === "egg";
    case "nonveg":
      return true;
  }
}

export function evaluateDishForUser(params: {
  dish: Pick<GuardrailDish, "vegType" | "jainFriendly" | "allergens">;
  userDiet: Diet;
  userAllergens: readonly string[];
}): DishEvaluation {
  const { dish, userDiet, userAllergens } = params;
  const normalizedUserAllergens = normalizeAllergens(userAllergens);
  const normalizedDishAllergens = new Set(normalizeAllergens(dish.allergens));
  const unverifiedAllergens = getUnverifiedAllergens(normalizedUserAllergens);

  const blockedReasons: string[] = [];
  const dietAllowed = isDishAllowedByDiet(
    userDiet,
    dish.vegType,
    dish.jainFriendly
  );
  if (!dietAllowed) {
    if (userDiet === "jain" && dish.vegType === "veg" && !dish.jainFriendly) {
      blockedReasons.push("DIET:not_jain_friendly");
    } else {
      blockedReasons.push(`DIET:${dish.vegType}`);
    }
  }

  const blockedAllergens = normalizedUserAllergens.filter((allergen) =>
    normalizedDishAllergens.has(allergen)
  );
  for (const allergen of blockedAllergens) {
    blockedReasons.push(`ALLERGEN:${allergen}`);
  }

  return {
    allowed: blockedReasons.length === 0,
    diet_blocked: !dietAllowed,
    blocked_allergens: blockedAllergens,
    blocked_reasons: blockedReasons,
    unverified_allergens: unverifiedAllergens,
    allergen_verification_status:
      unverifiedAllergens.length > 0
        ? "incomplete_taxonomy"
        : "verified_by_dataset",
  };
}

export function assertRestaurantOpen(restaurant: {
  id: string;
  name: string;
  isOpen: boolean;
}): void {
  if (!restaurant.isOpen) {
    throw new DomainError(
      "RESTAURANT_CLOSED",
      `Restaurant ${restaurant.id} (${restaurant.name}) is currently closed and cannot accept orders.`,
      422,
      { restaurant_id: restaurant.id, restaurant_name: restaurant.name }
    );
  }
}

export function assertDishAllowed(
  dish: GuardrailDish,
  user: GuardrailUser
): DishEvaluation {
  const evaluation = evaluateDishForUser({
    dish,
    userDiet: user.diet,
    userAllergens: user.allergens,
  });

  if (evaluation.blocked_allergens.length > 0) {
    throw new DomainError(
      "ALLERGEN_VIOLATION",
      `Dish ${dish.id} (${dish.name}) contains restricted allergen(s): ${evaluation.blocked_allergens.join(", ")}.`,
      422,
      {
        dish_id: dish.id,
        dish_name: dish.name,
        blocked_allergens: evaluation.blocked_allergens,
        blocked_reasons: evaluation.blocked_reasons,
      }
    );
  }

  if (evaluation.diet_blocked) {
    const reasonText =
      user.diet === "jain" && dish.vegType === "veg" && !dish.jainFriendly
        ? "is not marked Jain-friendly"
        : `has veg_type="${dish.vegType}" which violates diet "${user.diet}"`;
    throw new DomainError(
      "DIET_VIOLATION",
      `Dish ${dish.id} (${dish.name}) ${reasonText}.`,
      422,
      {
        dish_id: dish.id,
        dish_name: dish.name,
        user_diet: user.diet,
        dish_veg_type: dish.vegType,
        dish_jain_friendly: dish.jainFriendly,
        blocked_reasons: evaluation.blocked_reasons,
      }
    );
  }

  return evaluation;
}

export function requiresHighValueConfirmation(totalInr: number): boolean {
  return totalInr > HIGH_VALUE_ORDER_THRESHOLD_INR;
}

export function assertHighValueConfirmed(
  totalInr: number,
  confirmHighValue: boolean
): void {
  if (requiresHighValueConfirmation(totalInr) && !confirmHighValue) {
    throw new DomainError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Order total exceeds ₹${HIGH_VALUE_ORDER_THRESHOLD_INR.toLocaleString("en-IN")}. Ask the user to confirm again and re-call place_order with confirm_high_value: true.`,
      422,
      {
        total_inr: totalInr,
        threshold_inr: HIGH_VALUE_ORDER_THRESHOLD_INR,
        required_flag: "confirm_high_value",
      }
    );
  }
}

export function getSafetyWarningsForUser(
  allergens: readonly string[]
): { unverified_allergens: string[]; safety_warnings: string[] } {
  const unverified = getUnverifiedAllergens(normalizeAllergens(allergens));
  return {
    unverified_allergens: unverified,
    safety_warnings: buildAllergenSafetyWarnings(unverified),
  };
}

/**
 * Computes a deterministic SHA-256 hash over the canonical cart representation
 * (items sorted by dishId with authoritative DB prices and totals).
 */
export function computeCartHash(params: {
  userId: string;
  restaurantId: string;
  items: ReadonlyArray<{ dishId: string; quantity: number; unitPrice: number }>;
  subtotalInr: number;
  deliveryFeeInr: number;
  totalInr: number;
}): string {
  const sortedItems = [...params.items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((item) => [item.dishId, item.quantity, item.unitPrice]);

  const payload = JSON.stringify({
    userId: params.userId,
    restaurantId: params.restaurantId,
    items: sortedItems,
    subtotalInr: params.subtotalInr,
    deliveryFeeInr: params.deliveryFeeInr,
    totalInr: params.totalInr,
  });

  return crypto.createHash("sha256").update(payload, "utf8").digest("hex");
}
