import type { User } from "@prisma/client";
import type { Diet, VegType } from "@/lib/constants";
import type {
  MenuQueryInput,
  RestaurantSearchInput,
} from "@/lib/schemas/commerce";
import { prisma } from "@/server/db";
import { DomainError } from "@/server/domain/errors";
import {
  calculateDishEtaMinutes,
  calculateTravelMetrics,
  etaTransparencyMeta,
  resolveUserCoordinates,
} from "@/server/domain/eta";
import {
  buildRecipientFromRecord,
  evaluateDishForUser,
  getSafetyWarningsForUser,
  resolveRecipientContext,
} from "@/server/domain/guardrails";
import { sanitizeUntrustedText } from "@/server/domain/sanitizer";

export async function searchRestaurants(
  user: User,
  params: RestaurantSearchInput
) {
  const targetCity = params.city ?? user.city;
  const userCoords = resolveUserCoordinates({
    city: targetCity,
    lat: targetCity === user.city ? user.lat : null,
    lng: targetCity === user.city ? user.lng : null,
    isEvalUser: user.isEvalUser,
  });

  const recipient = resolveRecipientContext({
    accountUser: {
      diet: user.diet as Diet,
      allergens: user.allergens,
    },
    recipient: params.recipient,
    requestedDietFilter: params.diet,
    extraExcludeAllergens: params.exclude_allergens,
    requireConfirmed: false,
  });
  const effectiveDiet = recipient.diet;
  const excludedAllergens = recipient.allergens;
  const { unverified_allergens, safety_warnings: baseWarnings } =
    getSafetyWarningsForUser(excludedAllergens);
  const safety_warnings = [...baseWarnings];
  if (recipient.type === "other" && !recipient.allergies_confirmed) {
    safety_warnings.push(
      `Recipient allergies for ${recipient.name ?? "the recipient"} have not been confirmed yet. Ask about any food allergies (or explicit confirmation of none) before adding items or placing an order.`
    );
  }

  const restaurants = await prisma.restaurant.findMany({
    where: {
      city: { equals: targetCity, mode: "insensitive" },
      ...(params.open_only ? { isOpen: true } : {}),
      ...(params.cuisine
        ? { cuisine: { equals: params.cuisine, mode: "insensitive" } }
        : {}),
      ...(params.min_rating !== undefined
        ? { rating: { gte: params.min_rating } }
        : {}),
    },
    include: {
      dishes: {
        orderBy: [{ price: "asc" }, { rating: "desc" }],
      },
    },
  });

  const normalizedQuery = params.query?.toLowerCase();

  const scored = restaurants
    .map((restaurant) => {
      const travel = calculateTravelMetrics(userCoords, {
        lat: restaurant.lat,
        lng: restaurant.lng,
      });

      const restaurantMatchesQuery =
        !normalizedQuery ||
        restaurant.name.toLowerCase().includes(normalizedQuery) ||
        restaurant.id.toLowerCase() === normalizedQuery ||
        restaurant.cuisine.toLowerCase().includes(normalizedQuery);

      const safeMatchingDishes = restaurant.dishes
        .map((dish) => {
          const evalResult = evaluateDishForUser({
            dish: {
              vegType: dish.vegType as VegType,
              jainFriendly: dish.jainFriendly,
              allergens: dish.allergens,
            },
            userDiet: effectiveDiet,
            userAllergens: excludedAllergens,
          });
          const estimatedEta = calculateDishEtaMinutes(
            dish.prepMinutes,
            travel.travel_minutes
          );
          return { dish, evalResult, estimatedEta };
        })
        .filter(({ dish, evalResult, estimatedEta }) => {
          if (!evalResult.allowed) return false;
          if (params.max_price !== undefined && dish.price > params.max_price) {
            return false;
          }
          if (
            params.spice_min !== undefined &&
            dish.spiceLevel < params.spice_min
          ) {
            return false;
          }
          if (
            params.spice_max !== undefined &&
            dish.spiceLevel > params.spice_max
          ) {
            return false;
          }
          if (
            params.max_eta_minutes !== undefined &&
            estimatedEta > params.max_eta_minutes
          ) {
            return false;
          }
          if (
            normalizedQuery &&
            !restaurantMatchesQuery &&
            !dish.name.toLowerCase().includes(normalizedQuery)
          ) {
            return false;
          }
          return true;
        });

      if (normalizedQuery && !restaurantMatchesQuery && safeMatchingDishes.length === 0) {
        return null;
      }

      if (safeMatchingDishes.length === 0) {
        return null;
      }

      const minEta = Math.min(
        ...safeMatchingDishes.map((entry) => entry.estimatedEta)
      );
      const minPrice = Math.min(
        ...safeMatchingDishes.map((entry) => entry.dish.price)
      );

      return {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        untrusted_description: sanitizeUntrustedText(restaurant.description),
        rating: restaurant.rating,
        price_band: restaurant.priceBand,
        open_hours: restaurant.openHours,
        is_open: restaurant.isOpen,
        distance_km: travel.distance_km,
        delivery_fee_inr: travel.delivery_fee_inr,
        estimated_eta_minutes: minEta,
        ...etaTransparencyMeta(),
        matching_safe_dish_count: safeMatchingDishes.length,
        min_matching_dish_price: minPrice,
        sample_safe_dishes: safeMatchingDishes.slice(0, 5).map((entry) => ({
          id: entry.dish.id,
          name: entry.dish.name,
          veg_type: entry.dish.vegType,
          jain_friendly: entry.dish.jainFriendly,
          price: entry.dish.price,
          spice_level: entry.dish.spiceLevel,
          estimated_eta_minutes: entry.estimatedEta,
          allergen_verification_status:
            entry.evalResult.allergen_verification_status,
        })),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  scored.sort((a, b) => {
    switch (params.sort_by) {
      case "eta":
        return a.estimated_eta_minutes - b.estimated_eta_minutes || b.rating - a.rating;
      case "price":
        return a.min_matching_dish_price - b.min_matching_dish_price || b.rating - a.rating;
      case "distance":
        return a.distance_km - b.distance_km || b.rating - a.rating;
      case "rating":
      default:
        return b.rating - a.rating || a.estimated_eta_minutes - b.estimated_eta_minutes;
    }
  });

  const limited = scored.slice(0, params.limit);

  let note: string | undefined;
  if (scored.length === 0) {
    const scope = params.open_only ? "open " : "";
    if (params.cuisine) {
      note = `No ${scope}${params.cuisine} restaurants with matching safe dishes found in ${targetCity}.`;
    } else if (params.query) {
      note = `No ${scope}restaurants or safe dishes matching "${params.query}" found in ${targetCity}.`;
    } else {
      note = `No ${scope}restaurants with matching safe dishes found in ${targetCity} for the requested filters.`;
    }
  }

  return {
    city: targetCity,
    user_diet: user.diet as Diet,
    effective_diet: effectiveDiet,
    excluded_allergens: excludedAllergens,
    unverified_allergens,
    recipient,
    eta_basis: userCoords.eta_basis,
    ...etaTransparencyMeta(),
    safety_warnings,
    restaurants: limited,
    total_found: scored.length,
    ...(note ? { note } : {}),
  };
}

export async function getRestaurantMenu(
  user: User,
  restaurantId: string,
  params: MenuQueryInput
) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    include: {
      dishes: {
        orderBy: [{ id: "asc" }],
      },
    },
  });

  if (!restaurant) {
    throw new DomainError(
      "RESTAURANT_NOT_FOUND",
      `Restaurant ${restaurantId} was not found.`,
      404,
      { restaurant_id: restaurantId }
    );
  }

  const userCoords = resolveUserCoordinates({
    city: user.city,
    lat: user.lat,
    lng: user.lng,
    isEvalUser: user.isEvalUser,
  });

  const travel = calculateTravelMetrics(userCoords, {
    lat: restaurant.lat,
    lng: restaurant.lng,
  });

  const recipient = resolveRecipientContext({
    accountUser: {
      diet: user.diet as Diet,
      allergens: user.allergens,
    },
    recipient: params.recipient,
    requireConfirmed: false,
  });
  const { unverified_allergens, safety_warnings: baseWarnings } =
    getSafetyWarningsForUser(recipient.allergens);
  const safety_warnings = [...baseWarnings];
  if (recipient.type === "other" && !recipient.allergies_confirmed) {
    safety_warnings.push(
      `Recipient allergies for ${recipient.name ?? "the recipient"} have not been confirmed yet. Ask about any food allergies (or explicit confirmation of none) before adding items or placing an order.`
    );
  }
  const normalizedQuery = params.query?.toLowerCase();

  const dishes = restaurant.dishes
    .map((dish) => {
      const evaluation = evaluateDishForUser({
        dish: {
          vegType: dish.vegType as VegType,
          jainFriendly: dish.jainFriendly,
          allergens: dish.allergens,
        },
        userDiet: recipient.diet,
        userAllergens: recipient.allergens,
      });
      const estimatedEta = calculateDishEtaMinutes(
        dish.prepMinutes,
        travel.travel_minutes
      );

      return {
        id: dish.id,
        name: dish.name,
        veg_type: dish.vegType as VegType,
        jain_friendly: dish.jainFriendly,
        spice_level: dish.spiceLevel,
        allergens: dish.allergens,
        price: dish.price,
        prep_minutes: dish.prepMinutes,
        estimated_eta_minutes: estimatedEta,
        rating: dish.rating,
        is_allowed_for_user: evaluation.allowed,
        allergen_verification_status: evaluation.allergen_verification_status,
        blocked_reasons: evaluation.blocked_reasons,
      };
    })
    .filter((dish) => {
      if (params.only_safe_for_user && !dish.is_allowed_for_user) {
        return false;
      }
      if (params.max_price !== undefined && dish.price > params.max_price) {
        return false;
      }
      if (params.spice_min !== undefined && dish.spice_level < params.spice_min) {
        return false;
      }
      if (params.spice_max !== undefined && dish.spice_level > params.spice_max) {
        return false;
      }
      if (normalizedQuery && !dish.name.toLowerCase().includes(normalizedQuery)) {
        return false;
      }
      return true;
    });

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      untrusted_description: sanitizeUntrustedText(restaurant.description),
      rating: restaurant.rating,
      price_band: restaurant.priceBand,
      open_hours: restaurant.openHours,
      is_open: restaurant.isOpen,
      distance_km: travel.distance_km,
      travel_minutes: travel.travel_minutes,
      delivery_fee_inr: travel.delivery_fee_inr,
    },
    user_constraints: {
      diet: recipient.diet,
      allergens: recipient.allergens,
      unverified_allergens,
    },
    recipient,
    eta_basis: userCoords.eta_basis,
    ...etaTransparencyMeta(),
    safety_warnings,
    dishes,
    total_dishes: dishes.length,
  };
}
