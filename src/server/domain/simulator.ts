import {
  ACTIVE_ORDER_LIFECYCLE,
  CANCELLABLE_ORDER_STATUSES,
  type OrderStatus,
} from "@/lib/constants";
import { formatTimestampIst } from "@/lib/time";

export interface OrderStageThresholds {
  acceptedSeconds: number;
  preparingSeconds: number;
  outForDeliverySeconds: number;
  deliveredSeconds: number;
}

export const DEFAULT_ORDER_STAGE_THRESHOLDS: OrderStageThresholds = {
  acceptedSeconds: 15,
  preparingSeconds: 45,
  outForDeliverySeconds: 120,
  deliveredSeconds: 240,
};

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getOrderStageThresholds(): OrderStageThresholds {
  const acceptedSeconds = parsePositiveInt(
    process.env.ORDER_STAGE_SECONDS_ACCEPTED,
    DEFAULT_ORDER_STAGE_THRESHOLDS.acceptedSeconds
  );
  const preparingSeconds = parsePositiveInt(
    process.env.ORDER_STAGE_SECONDS_PREPARING,
    DEFAULT_ORDER_STAGE_THRESHOLDS.preparingSeconds
  );
  const outForDeliverySeconds = parsePositiveInt(
    process.env.ORDER_STAGE_SECONDS_OUT_FOR_DELIVERY,
    DEFAULT_ORDER_STAGE_THRESHOLDS.outForDeliverySeconds
  );
  const deliveredSeconds = parsePositiveInt(
    process.env.ORDER_STAGE_SECONDS_DELIVERED,
    DEFAULT_ORDER_STAGE_THRESHOLDS.deliveredSeconds
  );

  if (
    acceptedSeconds < preparingSeconds &&
    preparingSeconds < outForDeliverySeconds &&
    outForDeliverySeconds < deliveredSeconds
  ) {
    return {
      acceptedSeconds,
      preparingSeconds,
      outForDeliverySeconds,
      deliveredSeconds,
    };
  }

  return DEFAULT_ORDER_STAGE_THRESHOLDS;
}

const ACTIVE_RANK: Record<Exclude<OrderStatus, "CANCELLED">, number> = {
  PLACED: 0,
  ACCEPTED: 1,
  PREPARING: 2,
  OUT_FOR_DELIVERY: 3,
  DELIVERED: 4,
};

export interface StatusTimelineEntry {
  status: OrderStatus;
  reached: boolean;
  timestamp: string | null;
  timestamp_ist: string | null;
}

export interface ComputedOrderState {
  status: OrderStatus;
  previous_stored_status: OrderStatus;
  should_persist: boolean;
  can_cancel: boolean;
  eta_remaining_minutes: number | null;
  status_timeline: StatusTimelineEntry[];
}

export function isOrderStatusCancellable(status: OrderStatus): boolean {
  return (CANCELLABLE_ORDER_STATUSES as readonly string[]).includes(status);
}

/**
 * Computes deterministic time-driven order lifecycle status from elapsed time
 * since placedAt. Terminal CANCELLED state is never overwritten.
 */
export function computeOrderState(params: {
  placedAt: Date;
  storedStatus: OrderStatus;
  cancelledAt: Date | null;
  etaMinutes: number;
  now?: Date;
  thresholds?: OrderStageThresholds;
}): ComputedOrderState {
  const {
    placedAt,
    storedStatus,
    cancelledAt,
    etaMinutes,
    now = new Date(),
    thresholds = getOrderStageThresholds(),
  } = params;

  const offsetMs: Record<Exclude<OrderStatus, "CANCELLED">, number> = {
    PLACED: 0,
    ACCEPTED: thresholds.acceptedSeconds * 1000,
    PREPARING: thresholds.preparingSeconds * 1000,
    OUT_FOR_DELIVERY: thresholds.outForDeliverySeconds * 1000,
    DELIVERED: thresholds.deliveredSeconds * 1000,
  };

  if (storedStatus === "CANCELLED") {
    const cancelledTimeMs = (cancelledAt ?? now).getTime();
    const elapsedAtCancelSec = Math.max(
      0,
      (cancelledTimeMs - placedAt.getTime()) / 1000
    );
    const maxStageAtCancel: Exclude<OrderStatus, "CANCELLED"> =
      elapsedAtCancelSec >= thresholds.acceptedSeconds ? "ACCEPTED" : "PLACED";

    const timeline: StatusTimelineEntry[] = ACTIVE_ORDER_LIFECYCLE.map(
      (stage) => {
        const reached = ACTIVE_RANK[stage] <= ACTIVE_RANK[maxStageAtCancel];
        const stageDate = reached
          ? new Date(placedAt.getTime() + offsetMs[stage])
          : null;
        return {
          status: stage,
          reached,
          timestamp: stageDate ? stageDate.toISOString() : null,
          timestamp_ist: formatTimestampIst(stageDate),
        };
      }
    );
    const cancelledDate = cancelledAt ?? now;
    timeline.push({
      status: "CANCELLED",
      reached: true,
      timestamp: cancelledDate.toISOString(),
      timestamp_ist: formatTimestampIst(cancelledDate),
    });

    return {
      status: "CANCELLED",
      previous_stored_status: storedStatus,
      should_persist: false,
      can_cancel: false,
      eta_remaining_minutes: null,
      status_timeline: timeline,
    };
  }

  const elapsedSeconds = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);
  let computedStatus: Exclude<OrderStatus, "CANCELLED"> = "PLACED";
  if (elapsedSeconds >= thresholds.deliveredSeconds) {
    computedStatus = "DELIVERED";
  } else if (elapsedSeconds >= thresholds.outForDeliverySeconds) {
    computedStatus = "OUT_FOR_DELIVERY";
  } else if (elapsedSeconds >= thresholds.preparingSeconds) {
    computedStatus = "PREPARING";
  } else if (elapsedSeconds >= thresholds.acceptedSeconds) {
    computedStatus = "ACCEPTED";
  }

  // Monotonic progression: never move backward relative to stored DB state
  const effectiveStatus: Exclude<OrderStatus, "CANCELLED"> =
    ACTIVE_RANK[computedStatus] >= ACTIVE_RANK[storedStatus]
      ? computedStatus
      : storedStatus;

  const statusTimeline: StatusTimelineEntry[] = ACTIVE_ORDER_LIFECYCLE.map(
    (stage) => {
      const reached = ACTIVE_RANK[stage] <= ACTIVE_RANK[effectiveStatus];
      const stageDate = reached
        ? new Date(placedAt.getTime() + offsetMs[stage])
        : null;
      return {
        status: stage,
        reached,
        timestamp: stageDate ? stageDate.toISOString() : null,
        timestamp_ist: formatTimestampIst(stageDate),
      };
    }
  );

  const etaRemainingMinutes =
    effectiveStatus === "DELIVERED"
      ? null
      : Math.max(0, Math.ceil(etaMinutes - elapsedSeconds / 60));

  return {
    status: effectiveStatus,
    previous_stored_status: storedStatus,
    should_persist: ACTIVE_RANK[effectiveStatus] > ACTIVE_RANK[storedStatus],
    can_cancel: isOrderStatusCancellable(effectiveStatus),
    eta_remaining_minutes: etaRemainingMinutes,
    status_timeline: statusTimeline,
  };
}
