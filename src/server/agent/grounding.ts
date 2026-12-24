import type { CartSnapshot } from "@/server/services/cart.service";

export interface GroundedRestaurantFact {
  id: string;
  name?: string;
  city?: string;
  rating?: number;
}

export interface GroundedDishFact {
  id: string;
  restaurant_id?: string;
  name?: string;
  price?: number;
  line_totals?: number[];
  rating?: number;
  spice_level?: number;
  prep_minutes?: number;
  allergens?: string[];
}

export interface GroundingIndex {
  restaurants: Map<string, GroundedRestaurantFact>;
  dishes: Map<string, GroundedDishFact>;
}

export type GroundingIssueCode =
  | "UNKNOWN_DISH_ID"
  | "UNKNOWN_RESTAURANT_ID"
  | "PRICE_MISMATCH"
  | "RATING_MISMATCH";

export interface GroundingIssue {
  code: GroundingIssueCode;
  id: string;
  expected?: string | number;
  claimed?: string | number;
  message: string;
}

export function createGroundingIndex(initialCart?: CartSnapshot): GroundingIndex {
  const index: GroundingIndex = {
    restaurants: new Map(),
    dishes: new Map(),
  };

  if (initialCart && !initialCart.is_empty) {
    if (initialCart.restaurant) {
      index.restaurants.set(initialCart.restaurant.id, {
        id: initialCart.restaurant.id,
        name: initialCart.restaurant.name,
        city: initialCart.restaurant.city,
      });
    }
    for (const item of initialCart.items) {
      index.dishes.set(item.dish_id, {
        id: item.dish_id,
        restaurant_id: initialCart.restaurant?.id,
        name: item.name,
        price: item.unit_price,
        line_totals: [item.line_total],
        spice_level: item.spice_level,
        prep_minutes: item.prep_minutes,
        allergens: [...item.allergens],
      });
    }
  }

  return index;
}

function upsertDish(index: GroundingIndex, fact: GroundedDishFact) {
  const prev = index.dishes.get(fact.id);
  const lineTotals = new Set<number>([
    ...(prev?.line_totals ?? []),
    ...(fact.line_totals ?? []),
  ]);
  index.dishes.set(fact.id, {
    id: fact.id,
    restaurant_id: fact.restaurant_id ?? prev?.restaurant_id,
    name: fact.name ?? prev?.name,
    price: fact.price ?? prev?.price,
    line_totals: lineTotals.size > 0 ? Array.from(lineTotals) : undefined,
    rating: fact.rating ?? prev?.rating,
    spice_level: fact.spice_level ?? prev?.spice_level,
    prep_minutes: fact.prep_minutes ?? prev?.prep_minutes,
    allergens: fact.allergens ?? prev?.allergens,
  });
}

function recordCartLike(
  index: GroundingIndex,
  payload: Record<string, unknown>
) {
  const rest = payload.restaurant as Record<string, unknown> | null | undefined;
  const restId = typeof rest?.id === "string" ? rest.id : undefined;
  if (restId) {
    index.restaurants.set(restId, {
      id: restId,
      name: typeof rest?.name === "string" ? rest.name : undefined,
      city: typeof rest?.city === "string" ? rest.city : undefined,
      rating: typeof rest?.rating === "number" ? rest.rating : undefined,
    });
  }
  const items = Array.isArray(payload.items) ? payload.items : [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.dish_id !== "string") continue;
    upsertDish(index, {
      id: item.dish_id,
      restaurant_id: restId,
      name: typeof item.name === "string" ? item.name : undefined,
      price: typeof item.unit_price === "number" ? item.unit_price : undefined,
      line_totals:
        typeof item.line_total === "number" ? [item.line_total] : undefined,
      spice_level:
        typeof item.spice_level === "number" ? item.spice_level : undefined,
      prep_minutes:
        typeof item.prep_minutes === "number" ? item.prep_minutes : undefined,
      allergens: Array.isArray(item.allergens)
        ? (item.allergens.filter((a) => typeof a === "string") as string[])
        : undefined,
    });
  }
}

export function recordToolGroundingFacts(
  index: GroundingIndex,
  toolName: string,
  payload: Record<string, unknown>,
  isError: boolean
): void {
  if (isError) return;

  switch (toolName) {
    case "search_restaurants": {
      const restaurants = Array.isArray(payload.restaurants)
        ? payload.restaurants
        : [];
      for (const raw of restaurants) {
        if (!raw || typeof raw !== "object") continue;
        const r = raw as Record<string, unknown>;
        if (typeof r.id !== "string") continue;
        index.restaurants.set(r.id, {
          id: r.id,
          name: typeof r.name === "string" ? r.name : undefined,
          city: typeof r.city === "string" ? r.city : undefined,
          rating: typeof r.rating === "number" ? r.rating : undefined,
        });
        const samples = Array.isArray(r.sample_safe_dishes)
          ? r.sample_safe_dishes
          : [];
        for (const sRaw of samples) {
          if (!sRaw || typeof sRaw !== "object") continue;
          const s = sRaw as Record<string, unknown>;
          if (typeof s.id !== "string") continue;
          upsertDish(index, {
            id: s.id,
            restaurant_id: r.id,
            name: typeof s.name === "string" ? s.name : undefined,
            price: typeof s.price === "number" ? s.price : undefined,
            spice_level:
              typeof s.spice_level === "number" ? s.spice_level : undefined,
          });
        }
      }
      break;
    }
    case "get_menu": {
      const rest = payload.restaurant as Record<string, unknown> | undefined;
      const restId = typeof rest?.id === "string" ? rest.id : undefined;
      if (restId) {
        index.restaurants.set(restId, {
          id: restId,
          name: typeof rest?.name === "string" ? rest.name : undefined,
          city: typeof rest?.city === "string" ? rest.city : undefined,
          rating: typeof rest?.rating === "number" ? rest.rating : undefined,
        });
      }
      const dishes = Array.isArray(payload.dishes) ? payload.dishes : [];
      for (const dRaw of dishes) {
        if (!dRaw || typeof dRaw !== "object") continue;
        const d = dRaw as Record<string, unknown>;
        if (typeof d.id !== "string") continue;
        upsertDish(index, {
          id: d.id,
          restaurant_id: restId,
          name: typeof d.name === "string" ? d.name : undefined,
          price: typeof d.price === "number" ? d.price : undefined,
          rating: typeof d.rating === "number" ? d.rating : undefined,
          spice_level:
            typeof d.spice_level === "number" ? d.spice_level : undefined,
          prep_minutes:
            typeof d.prep_minutes === "number" ? d.prep_minutes : undefined,
          allergens: Array.isArray(d.allergens)
            ? (d.allergens.filter((a) => typeof a === "string") as string[])
            : undefined,
        });
      }
      break;
    }
    case "add_to_cart": {
      if (payload.cart && typeof payload.cart === "object") {
        recordCartLike(index, payload.cart as Record<string, unknown>);
      }
      break;
    }
    case "view_cart":
    case "preview_order":
    case "place_order":
    case "track_order": {
      recordCartLike(index, payload);
      break;
    }
    default:
      break;
  }
}

const DISH_ID_RE = /\bD\d{4}\b/g;
const RESTAURANT_ID_RE = /\bR\d{3}\b/g;
const PRICE_RE = /₹\s*([0-9][0-9,]*)/g;
const RATING_RE =
  /(?:\brating\s*[:=-]?\s*([0-5](?:\.\d+)?)|([0-5](?:\.\d+)?)\s*(?:\/\s*5|★|⭐))/gi;
const SPICE_PREFIX_RE = /\bspice(?:\s+level)?\s*[:=-]?\s*$/i;

/**
 * Checks an assistant response against the exact MCP tool facts seen in the
 * current turn (and live cart) to catch fabricated IDs and cross-row price /
 * rating mismatches (e.g. pairing D0436's price with another dish's rating).
 */
export function validateResponseGrounding(
  assistantText: string,
  index: GroundingIndex
): GroundingIssue[] {
  const issues: GroundingIssue[] = [];
  const hasAnyFacts = index.dishes.size > 0 || index.restaurants.size > 0;
  if (!assistantText.trim() || !hasAnyFacts) return issues;

  const seenUnknownDish = new Set<string>();
  const seenUnknownRest = new Set<string>();

  for (const match of assistantText.matchAll(RESTAURANT_ID_RE)) {
    const restId = match[0];
    if (!index.restaurants.has(restId) && !seenUnknownRest.has(restId)) {
      seenUnknownRest.add(restId);
      issues.push({
        code: "UNKNOWN_RESTAURANT_ID",
        id: restId,
        message: `Restaurant ID ${restId} was not returned by any MCP tool in this turn.`,
      });
    }
  }

  for (const match of assistantText.matchAll(DISH_ID_RE)) {
    const dishId = match[0];
    if (!index.dishes.has(dishId) && !seenUnknownDish.has(dishId)) {
      seenUnknownDish.add(dishId);
      issues.push({
        code: "UNKNOWN_DISH_ID",
        id: dishId,
        message: `Dish ID ${dishId} was not returned by any MCP tool in this turn.`,
      });
    }
  }

  // Per-line attribute check when a line references exactly one known dish ID
  const lines = assistantText.split(/\r?\n/);
  for (const line of lines) {
    const dishIdsOnLine = Array.from(
      new Set(Array.from(line.matchAll(DISH_ID_RE), (m) => m[0]))
    );
    if (dishIdsOnLine.length !== 1) continue;
    const dishId = dishIdsOnLine[0];
    const fact = index.dishes.get(dishId);
    if (!fact) continue;

    if (fact.price !== undefined) {
      const allowedPrices = new Set<number>([
        fact.price,
        ...(fact.line_totals ?? []),
      ]);
      for (const pm of line.matchAll(PRICE_RE)) {
        const claimed = Number.parseInt(pm[1].replace(/,/g, ""), 10);
        if (Number.isFinite(claimed) && !allowedPrices.has(claimed)) {
          issues.push({
            code: "PRICE_MISMATCH",
            id: dishId,
            expected: fact.price,
            claimed,
            message: `Dish ${dishId} price mismatch: tool returned ₹${fact.price}, response cited ₹${claimed}.`,
          });
        }
      }
    }

    if (fact.rating !== undefined) {
      for (const rm of line.matchAll(RATING_RE)) {
        const matchIndex = rm.index ?? 0;
        const prefix = line.slice(Math.max(0, matchIndex - 24), matchIndex);
        // Never treat "Spice Level: 5/5" as a dish rating of 5
        if (SPICE_PREFIX_RE.test(prefix)) continue;

        const rawNum = rm[1] ?? rm[2];
        const claimed = Number.parseFloat(rawNum);
        if (Number.isFinite(claimed) && Math.abs(claimed - fact.rating) > 0.01) {
          issues.push({
            code: "RATING_MISMATCH",
            id: dishId,
            expected: fact.rating,
            claimed,
            message: `Dish ${dishId} rating mismatch: tool returned ${fact.rating}, response cited ${claimed}.`,
          });
        }
      }
    }
  }

  return issues;
}
