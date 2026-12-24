import { describe, expect, it } from "vitest";
import { CITY_CENTROIDS, ETA_LABEL } from "@/lib/constants";
import {
  calculateCartEtaMinutes,
  calculateDishEtaMinutes,
  calculateTravelMetrics,
  etaTransparencyMeta,
  haversineKm,
  resolveUserCoordinates,
} from "@/server/domain/eta";

describe("ETA and delivery fee calculations", () => {
  it("computes accurate Haversine distance", () => {
    const same = haversineKm(CITY_CENTROIDS.Bengaluru, CITY_CENTROIDS.Bengaluru);
    expect(same).toBe(0);

    // Bengaluru -> Mumbai straight-line distance is roughly ~845 km
    const dist = haversineKm(CITY_CENTROIDS.Bengaluru, CITY_CENTROIDS.Mumbai);
    expect(dist).toBeGreaterThan(800);
    expect(dist).toBeLessThan(900);
  });

  it("applies 5-minute travel floor and correct fee tiers", () => {
    // Same point -> road 0 km -> floor 5 min, fee ₹25
    const near = calculateTravelMetrics(
      { lat: 12.96801, lng: 77.5871 },
      { lat: 12.96801, lng: 77.5871 }
    );
    expect(near.travel_minutes).toBe(5);
    expect(near.delivery_fee_inr).toBe(25);

    // ~3.5 km straight -> ~4.55 km road -> fee ₹40
    const mid = calculateTravelMetrics(
      { lat: 12.96801, lng: 77.5871 },
      { lat: 12.9995, lng: 77.5871 }
    );
    expect(mid.road_distance_km).toBeGreaterThan(3);
    expect(mid.road_distance_km).toBeLessThanOrEqual(6);
    expect(mid.delivery_fee_inr).toBe(40);
    expect(mid.travel_minutes).toBeGreaterThan(5);

    // ~6 km straight -> ~7.8 km road -> fee ₹55
    const far = calculateTravelMetrics(
      { lat: 12.96801, lng: 77.5871 },
      { lat: 13.022, lng: 77.5871 }
    );
    expect(far.road_distance_km).toBeGreaterThan(6);
    expect(far.delivery_fee_inr).toBe(55);
  });

  it("uses parallel kitchen prep time (max) for cart ETA", () => {
    expect(calculateDishEtaMinutes(18, 12)).toBe(30);
    expect(calculateCartEtaMinutes([], 12)).toBeNull();
    expect(
      calculateCartEtaMinutes(
        [{ prepMinutes: 10 }, { prepMinutes: 30 }, { prepMinutes: 18 }],
        12
      )
    ).toBe(42);
  });

  it("distinguishes city centroid default from custom coordinates", () => {
    const fallback = resolveUserCoordinates({
      city: "Bengaluru",
      lat: null,
      lng: null,
    });
    expect(fallback.eta_basis).toBe("city_centroid_default");
    expect(fallback.lat).toBe(CITY_CENTROIDS.Bengaluru.lat);

    const evalDefault = resolveUserCoordinates({
      city: "Bengaluru",
      lat: CITY_CENTROIDS.Bengaluru.lat,
      lng: CITY_CENTROIDS.Bengaluru.lng,
      isEvalUser: true,
    });
    expect(evalDefault.eta_basis).toBe("city_centroid_default");

    const custom = resolveUserCoordinates({
      city: "Bengaluru",
      lat: 12.9784,
      lng: 77.6408,
      isEvalUser: false,
    });
    expect(custom.eta_basis).toBe("user_coordinates");
  });

  it("always labels ETA as an estimate", () => {
    const meta = etaTransparencyMeta();
    expect(meta.eta_is_estimate).toBe(true);
    expect(meta.eta_label).toBe(ETA_LABEL);
    expect(meta.eta_label.toLowerCase()).toContain("estimate");
  });
});
