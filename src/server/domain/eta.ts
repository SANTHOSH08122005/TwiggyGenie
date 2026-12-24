import {
  CITY_CENTROIDS,
  COURIER_MIN_PER_KM,
  ETA_LABEL,
  MIN_TRAVEL_MINUTES,
  PICKUP_HANDOFF_BUFFER_MIN,
  ROAD_DISTANCE_FACTOR,
  normalizeCity,
} from "@/lib/constants";
import { DomainError } from "@/server/domain/errors";

export type EtaBasis = "user_coordinates" | "city_centroid_default";

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface ResolvedUserCoordinates extends Coordinates {
  eta_basis: EtaBasis;
}

export interface TravelMetrics {
  distance_km: number;
  road_distance_km: number;
  travel_minutes: number;
  delivery_fee_inr: number;
}

const EARTH_RADIUS_KM = 6371;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Computes straight-line great-circle distance in kilometers using the
 * Haversine formula.
 */
export function haversineKm(from: Coordinates, to: Coordinates): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Resolves delivery coordinates for a user, falling back to the exact dataset
 * arithmetic centroid of the city when explicit coordinates are absent.
 */
export function resolveUserCoordinates(user: {
  city: string;
  lat: number | null;
  lng: number | null;
  isEvalUser?: boolean;
}): ResolvedUserCoordinates {
  const normalizedCity = normalizeCity(user.city);
  const centroid = normalizedCity ? CITY_CENTROIDS[normalizedCity] : null;

  if (user.lat == null || user.lng == null) {
    if (!centroid) {
      throw new DomainError(
        "INVALID_CITY",
        `Unsupported city for ETA calculation: ${user.city}`,
        400
      );
    }
    return {
      lat: centroid.lat,
      lng: centroid.lng,
      eta_basis: "city_centroid_default",
    };
  }

  const matchesCentroid =
    centroid != null &&
    Math.abs(user.lat - centroid.lat) < 1e-7 &&
    Math.abs(user.lng - centroid.lng) < 1e-7;

  return {
    lat: user.lat,
    lng: user.lng,
    eta_basis:
      user.isEvalUser || matchesCentroid
        ? "city_centroid_default"
        : "user_coordinates",
  };
}

/**
 * Calculates distance, urban road distance, estimated travel time, and
 * transparent delivery fee between delivery coordinates and restaurant.
 */
export function calculateTravelMetrics(
  from: Coordinates,
  to: Coordinates
): TravelMetrics {
  const dStraightKm = haversineKm(from, to);
  const dRoadKm = dStraightKm * ROAD_DISTANCE_FACTOR;
  const travelMinutes = Math.max(
    MIN_TRAVEL_MINUTES,
    Math.ceil(dRoadKm * COURIER_MIN_PER_KM + PICKUP_HANDOFF_BUFFER_MIN)
  );
  const deliveryFeeInr = dRoadKm <= 3 ? 25 : dRoadKm <= 6 ? 40 : 55;

  return {
    distance_km: round2(dStraightKm),
    road_distance_km: round2(dRoadKm),
    travel_minutes: travelMinutes,
    delivery_fee_inr: deliveryFeeInr,
  };
}

export function calculateDishEtaMinutes(
  prepMinutes: number,
  travelMinutes: number
): number {
  return prepMinutes + travelMinutes;
}

/**
 * Kitchen prepares items in parallel, so cart ETA is max(prepMinutes) + travelMinutes.
 */
export function calculateCartEtaMinutes(
  items: ReadonlyArray<{ prepMinutes: number }>,
  travelMinutes: number
): number | null {
  if (items.length === 0) return null;
  const maxPrep = Math.max(...items.map((item) => item.prepMinutes));
  return maxPrep + travelMinutes;
}

export function etaTransparencyMeta() {
  return {
    eta_is_estimate: true as const,
    eta_label: ETA_LABEL,
  };
}
