"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  ChefHat,
  Clock,
  MapPin,
  PackageCheck,
  Radio,
  Truck,
  XCircle,
} from "lucide-react";
import { formatInr, type ClientOrderSummary } from "@/lib/client-types";
import { formatTimeOnlyIst, formatTimestampIst } from "@/lib/time";

const ACTIVE_STEPS = [
  { key: "PLACED", label: "Placed", icon: PackageCheck },
  { key: "ACCEPTED", label: "Accepted", icon: CheckCircle2 },
  { key: "PREPARING", label: "Preparing", icon: ChefHat },
  { key: "OUT_FOR_DELIVERY", label: "On the way", icon: Truck },
  { key: "DELIVERED", label: "Delivered", icon: CheckCircle2 },
] as const;

const STATUS_BADGE: Record<ClientOrderSummary["status"], string> = {
  PLACED: "bg-blue-50 text-blue-700 border-blue-200",
  ACCEPTED: "bg-indigo-50 text-indigo-700 border-indigo-200",
  PREPARING: "bg-amber-50 text-amber-800 border-amber-200",
  OUT_FOR_DELIVERY: "bg-orange-50 text-orange-700 border-orange-200",
  DELIVERED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  CANCELLED: "bg-red-50 text-red-700 border-red-200",
};

export function OrderCard({
  initialOrder,
}: {
  initialOrder: ClientOrderSummary;
}) {
  const [order, setOrder] = useState(initialOrder);
  const [liveConnected, setLiveConnected] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isTerminal =
    order.status === "DELIVERED" || order.status === "CANCELLED";

  useEffect(() => {
    if (isTerminal) {
      setLiveConnected(false);
      return;
    }

    const es = new EventSource(`/api/orders/${order.order_id}/stream`);
    es.onopen = () => setLiveConnected(true);
    es.addEventListener("status", (event) => {
      try {
        const updated = JSON.parse(event.data) as ClientOrderSummary;
        setOrder(updated);
      } catch {
        // ignore malformed chunk
      }
    });
    es.onerror = () => {
      setLiveConnected(false);
    };

    return () => {
      es.close();
      setLiveConnected(false);
    };
  }, [order.order_id, isTerminal]);

  async function handleCancel() {
    setCancelling(true);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${order.order_id}/cancel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          cancelReason.trim() ? { reason: cancelReason.trim() } : {}
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? "Could not cancel order.");
        return;
      }
      setCancelOpen(false);
      const refreshed = await fetch(`/api/orders/${order.order_id}`);
      if (refreshed.ok) {
        setOrder((await refreshed.json()) as ClientOrderSummary);
      }
    } catch {
      setError("Network error while cancelling order.");
    } finally {
      setCancelling(false);
    }
  }

  return (
    <article className="overflow-hidden rounded-3xl border border-[#E7E3DC] bg-white shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E7E3DC] px-6 py-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg font-bold text-[#141413]">
              {order.restaurant.name}
            </h2>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${STATUS_BADGE[order.status]}`}
            >
              {order.status.replaceAll("_", " ")}
            </span>
            {liveConnected && !isTerminal && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                <Radio className="h-3 w-3 animate-pulse" />
                Live
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-[#57534E]">
            <span className="font-mono font-semibold text-[#141413]">
              {order.order_id}
            </span>{" "}
            · {order.restaurant.city} · Placed{" "}
            {order.placed_at_ist ?? formatTimestampIst(order.placed_at) ?? "—"}
          </p>
        </div>

        <div className="text-right">
          <p className="text-xl font-extrabold text-[#141413]">
            {formatInr(order.total_inr)}
          </p>
          <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-[#57534E]">
            <Clock className="h-3.5 w-3.5 text-orange-600" />
            {order.status === "DELIVERED"
              ? "Delivered"
              : order.status === "CANCELLED"
                ? "Cancelled"
                : `Est. ~${order.eta_remaining_minutes ?? order.estimated_eta_minutes} min left (estimate)`}
          </p>
        </div>
      </div>

      {/* Progress stepper */}
      <div className="border-b border-[#E7E3DC] bg-[#FAF8F5] px-6 py-5">
        {order.status === "CANCELLED" ? (
          <div className="flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <XCircle className="h-5 w-5 shrink-0" />
            <div>
              <p className="font-bold">This order was cancelled</p>
              {(order.cancelled_at_ist || order.cancelled_at) && (
                <p className="text-xs">
                  Cancelled at{" "}
                  {order.cancelled_at_ist ?? formatTimestampIst(order.cancelled_at)}
                </p>
              )}
              {order.cancel_reason && (
                <p className="text-xs">Reason: {order.cancel_reason}</p>
              )}
            </div>
          </div>
        ) : (
          <ol className="grid grid-cols-5 gap-2">
            {ACTIVE_STEPS.map(({ key, label, icon: Icon }) => {
              const entry = order.status_timeline.find((t) => t.status === key);
              const reached = Boolean(entry?.reached);
              const isCurrent = order.status === key;
              const stageTimeIst = entry?.timestamp
                ? formatTimeOnlyIst(entry.timestamp)
                : null;
              return (
                <li key={key} className="flex flex-col items-center text-center">
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-full border-2 transition ${
                      isCurrent
                        ? "border-orange-600 bg-orange-600 text-white shadow-md shadow-orange-600/25"
                        : reached
                          ? "border-emerald-600 bg-emerald-50 text-emerald-700"
                          : "border-[#D6D1C7] bg-white text-stone-400"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span
                    className={`mt-1.5 text-[11px] font-semibold ${
                      isCurrent
                        ? "text-orange-700"
                        : reached
                          ? "text-[#141413]"
                          : "text-stone-400"
                    }`}
                  >
                    {label}
                  </span>
                  {reached && stageTimeIst && (
                    <span className="mt-0.5 text-[10px] text-[#57534E]">
                      {stageTimeIst}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {/* Items & address */}
      <div className="grid gap-5 px-6 py-5 md:grid-cols-12">
        <div className="md:col-span-7">
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#57534E]">
            Items
          </p>
          <ul className="space-y-1.5 text-sm">
            {order.items.map((item) => (
              <li
                key={item.dish_id}
                className="flex items-center justify-between gap-2"
              >
                <span className="text-[#141413]">
                  <span className="font-semibold">{item.quantity}×</span>{" "}
                  {item.name}
                </span>
                <span className="font-medium text-[#57534E]">
                  {formatInr(item.line_total)}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-[#E7E3DC] pt-2.5 text-xs text-[#57534E]">
            <span>Subtotal: {formatInr(order.subtotal_inr)}</span>
            <span>Est. fee: {formatInr(order.delivery_fee_inr)}</span>
            {order.high_value_confirmed && (
              <span className="font-semibold text-orange-700">
                High-value approved
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-col justify-between gap-4 md:col-span-5">
          <div className="flex items-start gap-2 text-sm">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-orange-600" />
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#57534E]">
                Delivery address
              </p>
              <p className="mt-0.5 text-[#141413]">{order.delivery_address}</p>
            </div>
          </div>

          {order.can_cancel && !cancelOpen && (
            <button
              type="button"
              onClick={() => setCancelOpen(true)}
              className="self-start rounded-xl border border-red-200 px-3.5 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-50"
            >
              Cancel order
            </button>
          )}

          {cancelOpen && (
            <div className="space-y-2 rounded-2xl border border-red-200 bg-red-50/70 p-3">
              <input
                type="text"
                placeholder="Reason (optional)"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="w-full rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-red-400"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={handleCancel}
                  className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {cancelling ? "Cancelling…" : "Confirm cancel"}
                </button>
                <button
                  type="button"
                  onClick={() => setCancelOpen(false)}
                  className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#57534E] hover:bg-stone-100"
                >
                  Keep order
                </button>
              </div>
            </div>
          )}

          {error && (
            <p className="text-xs font-medium text-red-700">{error}</p>
          )}
        </div>
      </div>
    </article>
  );
}
