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

export interface RecipientSpec {
  type: "self" | "other";
  name?: string | null;
  diet?: Diet | null;
  allergens?: readonly string[];
  allergies_confirmed?: boolean;
}

export interface ResolvedRecipient {
  type: "self" | "other";
  name: string | null;
  diet: Diet;
  allergens: string[];
  allergies_confirmed: boolean;
  uses_account_profile: boolean;
}

export function normalizeRecipientName(name?: string | null): string | null {
  const cleaned = name?.replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, 60) : null;
}

export function areRecipientsEquivalent(
  a: ResolvedRecipient,
  b: ResolvedRecipient
): boolean {
  return (
    a.type === b.type &&
    (a.name ?? "").toLowerCase() === (b.name ?? "").toLowerCase() &&
    a.diet === b.diet &&
    JSON.stringify(a.allergens) === JSON.stringify(b.allergens) &&
    a.allergies_confirmed === b.allergies_confirmed
  );
}

/**
 * Resolves the effective dietary and allergen constraints for the actual
 * recipient of an order:
 * - type === "self" (default): ALWAYS enforces the account owner's saved diet
 *   as a hard floor and unions all saved allergens (cannot loosen/drop).
 * - type === "other": uses ONLY the recipient's explicitly stated diet and
 *   allergens (never silently applies the account owner's restrictions, and
 *   never silently assumes allergies are confirmed).
 *
 * When `requireConfirmed` is true (cart mutation, preview, order placement),
 * an "other" recipient MUST have an explicit `diet` and `allergies_confirmed: true`.
 */
export function resolveRecipientContext(params: {
  accountUser: GuardrailUser;
  recipient?: RecipientSpec | null;
  requestedDietFilter?: Diet;
  extraExcludeAllergens?: readonly string[];
  requireConfirmed?: boolean;
}): ResolvedRecipient {
  const {
    accountUser,
    recipient,
    requestedDietFilter,
    extraExcludeAllergens = [],
    requireConfirmed = false,
  } = params;

  if (!recipient || recipient.type === "self") {
    return {
      type: "self",
      name: null,
      diet: resolveEffectiveDiet(accountUser.diet, requestedDietFilter),
      allergens: resolveEffectiveAllergens(
        accountUser.allergens,
        extraExcludeAllergens
      ),
      allergies_confirmed: true,
      uses_account_profile: true,
    };
  }

  const normalizedName = normalizeRecipientName(recipient.name);
  const allergiesConfirmed = recipient.allergies_confirmed === true;

  if (requireConfirmed && !recipient.diet) {
    throw new DomainError(
      "RECIPIENT_DIET_REQUIRED",
      `Please specify the dietary preference (veg, jain, eggetarian, or nonveg) for ${normalizedName ?? "the recipient"} before adding items or placing this order.`,
      422,
      { recipient_name: normalizedName }
    );
  }

  if (requireConfirmed && !allergiesConfirmed) {
    throw new DomainError(
      "RECIPIENT_ALLERGIES_REQUIRED",
      `Please confirm whether ${normalizedName ?? "the recipient"} has any food allergies (or explicitly confirm none) before adding items or placing this order.`,
      422,
      { recipient_name: normalizedName }
    );
  }

  const baseDiet: Diet = recipient.diet ?? "nonveg";
  const effectiveDiet = resolveEffectiveDiet(baseDiet, requestedDietFilter);
  const baseAllergens = normalizeAllergens(recipient.allergens ?? []);
  const effectiveAllergens = normalizeAllergens([
    ...baseAllergens,
    ...extraExcludeAllergens,
  ]);

  return {
    type: "other",
    name: normalizedName,
    diet: effectiveDiet,
    allergens: effectiveAllergens,
    allergies_confirmed: allergiesConfirmed,
    uses_account_profile: false,
  };
}

export function buildRecipientFromRecord(
  record: {
    recipientType?: string | null;
    recipientName?: string | null;
    recipientDiet?: Diet | null;
    recipientAllergens?: readonly string[] | null;
    recipientAllergiesConfirmed?: boolean | null;
  },
  accountUser: GuardrailUser
): ResolvedRecipient {
  if (!record.recipientType || record.recipientType === "self") {
    return resolveRecipientContext({ accountUser, recipient: { type: "self" } });
  }
  return {
    type: "other",
    name: normalizeRecipientName(record.recipientName),
    diet: (record.recipientDiet as Diet | null) ?? "nonveg",
    allergens: normalizeAllergens(record.recipientAllergens ?? []),
    allergies_confirmed: record.recipientAllergiesConfirmed === true,
    uses_account_profile: false,
  };
}

export function formatRecipientSummary(recipient: ResolvedRecipient): string {
  if (recipient.type === "self") {
    return `yourself (${recipient.diet}${recipient.allergens.length > 0 ? `, avoid: ${recipient.allergens.join(", ")}` : ", no saved allergens"})`;
  }
  const who = recipient.name ?? "someone else";
  const allergyText = !recipient.allergies_confirmed
    ? "allergies NOT yet confirmed"
    : recipient.allergens.length > 0
      ? `avoid: ${recipient.allergens.join(", ")}`
      : "no allergies confirmed";
  return `${who} (${recipient.diet}, ${allergyText})`;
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
  recipient?: ResolvedRecipient;
}): string {
  const sortedItems = [...params.items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((item) => [item.dishId, item.quantity, item.unitPrice]);

  const basePayload: Record<string, unknown> = {
    userId: params.userId,
    restaurantId: params.restaurantId,
    items: sortedItems,
    subtotalInr: params.subtotalInr,
    deliveryFeeInr: params.deliveryFeeInr,
    totalInr: params.totalInr,
  };

  // Include recipient details when ordering for someone else so switching
  // recipient always invalidates the confirmation hash.
  if (params.recipient && params.recipient.type === "other") {
    basePayload.recipient = {
      type: params.recipient.type,
      name: params.recipient.name,
      diet: params.recipient.diet,
      allergens: params.recipient.allergens,
      allergies_confirmed: params.recipient.allergies_confirmed,
    };
  }

  return crypto
    .createHash("sha256")
    .update(JSON.stringify(basePayload), "utf8")
    .digest("hex");
}
