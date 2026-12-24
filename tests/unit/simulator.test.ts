import { describe, expect, it } from "vitest";
import {
  DEFAULT_ORDER_STAGE_THRESHOLDS,
  computeOrderState,
} from "@/server/domain/simulator";

describe("deterministic order-status simulator", () => {
  const placedAt = new Date("2026-12-21T12:00:00.000Z");

  const boundaries = [
    { sec: 0, status: "PLACED", canCancel: true },
    { sec: 14, status: "PLACED", canCancel: true },
    { sec: 15, status: "ACCEPTED", canCancel: true },
    { sec: 44, status: "ACCEPTED", canCancel: true },
    { sec: 45, status: "PREPARING", canCancel: false },
    { sec: 119, status: "PREPARING", canCancel: false },
    { sec: 120, status: "OUT_FOR_DELIVERY", canCancel: false },
    { sec: 239, status: "OUT_FOR_DELIVERY", canCancel: false },
    { sec: 240, status: "DELIVERED", canCancel: false },
    { sec: 600, status: "DELIVERED", canCancel: false },
  ] as const;

  it.each(boundaries)(
    "at +$sec s -> $status (canCancel=$canCancel)",
    ({ sec, status, canCancel }) => {
      const state = computeOrderState({
        placedAt,
        storedStatus: "PLACED",
        cancelledAt: null,
        etaMinutes: 25,
        now: new Date(placedAt.getTime() + sec * 1000),
        thresholds: DEFAULT_ORDER_STAGE_THRESHOLDS,
      });

      expect(state.status).toBe(status);
      expect(state.can_cancel).toBe(canCancel);
      expect(state.should_persist).toBe(status !== "PLACED");
      if (status === "DELIVERED") {
        expect(state.eta_remaining_minutes).toBeNull();
      } else {
        expect(state.eta_remaining_minutes).not.toBeNull();
      }
    }
  );

  it("never overwrites terminal CANCELLED status", () => {
    const state = computeOrderState({
      placedAt,
      storedStatus: "CANCELLED",
      cancelledAt: new Date(placedAt.getTime() + 10_000),
      etaMinutes: 25,
      now: new Date(placedAt.getTime() + 3600_000),
      thresholds: DEFAULT_ORDER_STAGE_THRESHOLDS,
    });
    expect(state.status).toBe("CANCELLED");
    expect(state.can_cancel).toBe(false);
    expect(state.should_persist).toBe(false);
    expect(state.eta_remaining_minutes).toBeNull();
    expect(state.status_timeline.some((e) => e.status === "CANCELLED" && e.reached)).toBe(
      true
    );
  });

  it("progresses monotonically and never moves backward", () => {
    const state = computeOrderState({
      placedAt,
      storedStatus: "PREPARING",
      cancelledAt: null,
      etaMinutes: 25,
      now: new Date(placedAt.getTime() + 10_000),
      thresholds: DEFAULT_ORDER_STAGE_THRESHOLDS,
    });
    expect(state.status).toBe("PREPARING");
    expect(state.can_cancel).toBe(false);
    expect(state.should_persist).toBe(false);
  });

  it("populates IST timestamps for all 5 lifecycle stages and CANCELLED without changing UTC timestamps", () => {
    const baseUtc = new Date("2026-12-22T11:37:00.000Z"); // 5:07 PM IST
    const delivered = computeOrderState({
      placedAt: baseUtc,
      storedStatus: "PLACED",
      cancelledAt: null,
      etaMinutes: 25,
      now: new Date(baseUtc.getTime() + 300_000),
      thresholds: DEFAULT_ORDER_STAGE_THRESHOLDS,
    });

    expect(delivered.status).toBe("DELIVERED");
    for (const stage of ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]) {
      const entry = delivered.status_timeline.find((e) => e.status === stage);
      expect(entry?.reached).toBe(true);
      expect(entry?.timestamp?.endsWith("Z")).toBe(true);
      expect(entry?.timestamp_ist).toContain("IST");
      expect(entry?.timestamp_ist).not.toContain("11:37");
    }
    const placedEntry = delivered.status_timeline.find((e) => e.status === "PLACED");
    expect(placedEntry?.timestamp).toBe("2026-12-22T11:37:00.000Z");
    expect(placedEntry?.timestamp_ist).toContain("5:07 PM IST");

    const cancelledAt = new Date("2026-12-22T11:37:20.000Z");
    const cancelled = computeOrderState({
      placedAt: baseUtc,
      storedStatus: "CANCELLED",
      cancelledAt,
      etaMinutes: 25,
      now: new Date(baseUtc.getTime() + 60_000),
      thresholds: DEFAULT_ORDER_STAGE_THRESHOLDS,
    });
    const cancelEntry = cancelled.status_timeline.find((e) => e.status === "CANCELLED");
    expect(cancelEntry?.timestamp).toBe("2026-12-22T11:37:20.000Z");
    expect(cancelEntry?.timestamp_ist).toContain("5:07 PM IST");
  });
});
