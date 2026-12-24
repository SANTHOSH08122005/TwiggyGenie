export const DIET_VALUES = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIET_VALUES)[number];

export const DATASET_CITIES = [
  "Bengaluru",
  "Chennai",
  "Delhi",
  "Hyderabad",
  "Mumbai",
  "Pune",
] as const;
export type DatasetCity = (typeof DATASET_CITIES)[number];

/**
 * Exact arithmetic centroids computed from the 20 restaurants per city
 * in dataset/restaurants.json. Used when a user or eval profile does not
 * supply explicit delivery coordinates.
 */
export const CITY_CENTROIDS: Record<DatasetCity, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.96801, lng: 77.5871 },
  Chennai: { lat: 13.06893, lng: 80.27467 },
  Delhi: { lat: 28.62248, lng: 77.21457 },
  Hyderabad: { lat: 17.38923, lng: 78.48036 },
  Mumbai: { lat: 19.05897, lng: 72.87822 },
  Pune: { lat: 18.51159, lng: 73.87447 },
};

/**
 * Allergens explicitly present in the supplied official dataset.
 * Note: "fish" is intentionally NOT in this list because the dataset
 * allergen taxonomy does not include fish.
 */
export const DATASET_ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;

export type DatasetAllergen = (typeof DATASET_ALLERGENS)[number];

const ALLERGEN_SYNONYMS: Record<string, string> = {
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  milk: "dairy",
  lactose: "dairy",
  eggs: "egg",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  nuts: "tree_nut",
  shellfishes: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  soya: "soy",
  soybean: "soy",
  soybeans: "soy",
  wheat: "gluten",
};

const CITY_LOOKUP: Record<string, DatasetCity> = {
  bengaluru: "Bengaluru",
  bangalore: "Bengaluru",
  chennai: "Chennai",
  delhi: "Delhi",
  "new delhi": "Delhi",
  hyderabad: "Hyderabad",
  mumbai: "Mumbai",
  pune: "Pune",
};

export function normalizeDiet(value: string): string {
  const cleaned = value.trim().toLowerCase();
  if (cleaned === "non-veg" || cleaned === "non veg" || cleaned === "non_veg") {
    return "nonveg";
  }
  if (cleaned === "vegetarian") {
    return "veg";
  }
  if (cleaned === "egg") {
    return "eggetarian";
  }
  return cleaned;
}

export function normalizeCity(value: string): DatasetCity | null {
  const cleaned = value.trim().toLowerCase();
  return CITY_LOOKUP[cleaned] ?? null;
}

/**
 * Normalizes allergen strings to lowercase canonical tokens while preserving
 * allergens absent from the dataset taxonomy (such as "fish") so downstream
 * services can surface safety limitations instead of dropping them.
 */
export function normalizeAllergens(values: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const raw of values) {
    const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
    if (!cleaned) continue;
    const mapped = ALLERGEN_SYNONYMS[cleaned] ?? cleaned.replace(/\s+/g, "_");
    seen.add(mapped);
  }
  return Array.from(seen).sort();
}

export function getUnverifiedAllergens(allergens: readonly string[]): string[] {
  const known = new Set<string>(DATASET_ALLERGENS);
  return allergens.filter((a) => !known.has(a));
}

export const SESSION_COOKIE_NAME = "twiggy_session";
export const BEARER_TOKEN_PREFIX = "twg_";

export const VEG_TYPE_VALUES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPE_VALUES)[number];

export const ORDER_STATUS_VALUES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUS_VALUES)[number];

export const ACTIVE_ORDER_LIFECYCLE = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

export const CANCELLABLE_ORDER_STATUSES = ["PLACED", "ACCEPTED"] as const;

export const HIGH_VALUE_ORDER_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_SECONDS = 600; // 10 minutes
export const CONFIRMATION_ID_PREFIX = "cfm_";
export const ORDER_ID_PREFIX = "ORD-";

export const ETA_LABEL = "Estimated delivery time (not guaranteed)";

export const ROAD_DISTANCE_FACTOR = 1.3;
export const COURIER_MIN_PER_KM = 3; // 20 km/h
export const PICKUP_HANDOFF_BUFFER_MIN = 3;
export const MIN_TRAVEL_MINUTES = 5;

export function buildAllergenSafetyWarnings(
  unverifiedAllergens: readonly string[]
): string[] {
  if (unverifiedAllergens.length === 0) return [];
  const list = unverifiedAllergens.join(", ");
  return [
    `Allergen safety limitation: the official dataset does not track [${list}] in its allergen taxonomy (tracked tags: ${DATASET_ALLERGENS.join(", ")}). An empty allergens list does NOT prove a dish is free of ${list}; please verify ingredients directly with the restaurant before ordering.`,
  ];
}
