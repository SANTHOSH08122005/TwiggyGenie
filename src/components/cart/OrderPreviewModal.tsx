"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  RefreshCw,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  formatInr,
  type ClientOrderPreview,
} from "@/lib/client-types";
import { formatTimestampIst } from "@/lib/time";

export function OrderPreviewModal({
  preview,
  onClose,
  onRefreshPreview,
  onOrderPlaced,
}: {
  preview: ClientOrderPreview;
  onClose: () => void;
  onRefreshPreview: (addressOverride?: string) => Promise<void>;
  onOrderPlaced: (orderId: string) => void;
}) {
  const [confirmHighValue, setConfirmHighValue] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<{ code?: string; message: string } | null>(
    null
  );
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.floor((new Date(preview.expires_at).getTime() - Date.now()) / 1000))
  );

  useEffect(() => {
    setConfirmHighValue(false);
    setError(null);
    const update = () => {
      setSecondsLeft(
        Math.max(
          0,
          Math.floor((new Date(preview.expires_at).getTime() - Date.now()) / 1000)
        )
      );
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [preview.confirmation_id, preview.expires_at]);

  const expired = secondsLeft === 0;
  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, "0");

  const needsRefresh =
    expired ||
    error?.code === "CONFIRMATION_EXPIRED" ||
    error?.code === "CONFIRMATION_SUPERSEDED" ||
    error?.code === "CONFIRMATION_INVALID" ||
    error?.code === "CART_CHANGED";

  async function handlePlaceOrder() {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          confirmation_id: preview.confirmation_id,
          confirm_high_value: preview.requires_high_value_confirmation
            ? confirmHighValue
            : false,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError({
          code: data?.error?.code,
          message: data?.error?.message ?? "Could not place order.",
        });
        return;
      }
      onOrderPlaced(data.order_id);
    } catch {
      setError({ message: "Network error while placing order. Please try again." });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRefresh() {
    setRefreshing(true);
    setError(null);
    try {
      await onRefreshPreview(preview.delivery_address);
    } finally {
      setRefreshing(false);
    }
  }

  const canSubmit =
    !submitting &&
    !expired &&
    (!preview.requires_high_value_confirmation || confirmHighValue);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141413]/55 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
    >
      <div className="nice-scroll max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-[#E7E3DC] bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#E7E3DC] px-6 py-5">
          <div>
            <h2
              id="preview-modal-title"
              className="text-xl font-extrabold text-[#141413]"
            >
              Confirm your order
            </h2>
            <p className="mt-0.5 text-sm text-[#57534E]">
              {preview.restaurant.name} · {preview.restaurant.city}
            </p>
            {preview.recipient?.type === "other" && (
              <p className="mt-1 inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                For: {preview.recipient.name ?? "someone else"} ·{" "}
                {preview.recipient.diet} ·{" "}
                {preview.recipient.allergens.length > 0
                  ? `avoid: ${preview.recipient.allergens.join(", ")}`
                  : "no allergies confirmed"}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-stone-400 transition hover:bg-[#F2EEE7] hover:text-[#141413]"
            aria-label="Close preview"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 px-6 py-5">
          {/* Expiry & ETA bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#FAF8F5] px-4 py-3 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#141413]">
              <Clock className="h-4 w-4 text-orange-600" />
              Est. delivery ~{preview.estimated_eta_minutes} min{" "}
              <span className="text-[#57534E]">(estimate, not guaranteed)</span>
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 font-semibold ${
                expired
                  ? "bg-red-100 text-red-700"
                  : secondsLeft < 120
                    ? "bg-amber-100 text-amber-800"
                    : "bg-emerald-50 text-emerald-700"
              }`}
              title={`Expires at ${preview.expires_at_ist ?? formatTimestampIst(preview.expires_at) ?? ""}`}
            >
              {expired
                ? "Preview expired"
                : `Expires in ${mins}:${secs} (${preview.expires_at_ist ?? formatTimestampIst(preview.expires_at) ?? ""})`}
            </span>
          </div>

          {/* Delivery address */}
          <div className="flex items-start gap-2.5 text-sm">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-orange-600" />
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#57534E]">
                Delivering to
              </p>
              <p className="font-medium text-[#141413]">
                {preview.delivery_address}
              </p>
            </div>
          </div>

          {/* Items */}
          <div className="divide-y divide-[#E7E3DC] rounded-2xl border border-[#E7E3DC]">
            {preview.items.map((item) => (
              <div
                key={item.dish_id}
                className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-[#141413]">
                    {item.quantity} × {item.name}
                  </p>
                  <p className="text-xs text-[#57534E]">
                    {item.dish_id} · {formatInr(item.unit_price)} each
                  </p>
                </div>
                <span className="font-semibold text-[#141413]">
                  {formatInr(item.line_total)}
                </span>
              </div>
            ))}
          </div>

          {/* Totals */}
          <div className="space-y-1.5 rounded-2xl bg-[#FAF8F5] p-4 text-sm">
            <div className="flex justify-between text-[#57534E]">
              <span>Subtotal</span>
              <span className="font-medium text-[#141413]">
                {formatInr(preview.subtotal_inr)}
              </span>
            </div>
            <div className="flex justify-between text-[#57534E]">
              <span>Estimated delivery fee</span>
              <span className="font-medium text-[#141413]">
                {formatInr(preview.delivery_fee_inr)}
              </span>
            </div>
            <div className="flex justify-between border-t border-[#E7E3DC] pt-2 text-base font-extrabold text-[#141413]">
              <span>Estimated total</span>
              <span>{formatInr(preview.total_inr)}</span>
            </div>
          </div>

          {/* Warnings */}
          {preview.warnings.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
              {preview.warnings.map((w, i) => (
                <p key={i} className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>{w}</span>
                </p>
              ))}
            </div>
          )}

          {/* Separate explicit high-value approval (> ₹2,000) */}
          {preview.requires_high_value_confirmation && (
            <label className="flex cursor-pointer items-start gap-3 rounded-2xl border-2 border-orange-300 bg-orange-50/70 p-4 text-sm text-[#141413]">
              <input
                type="checkbox"
                checked={confirmHighValue}
                onChange={(e) => setConfirmHighValue(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-orange-400 text-orange-600 focus:ring-orange-500"
              />
              <span>
                <span className="inline-flex items-center gap-1.5 font-bold text-orange-900">
                  <ShieldAlert className="h-4 w-4" />
                  High-value order approval required
                </span>
                <span className="mt-0.5 block text-xs text-orange-950/80">
                  I explicitly approve placing this order totaling{" "}
                  <strong>{formatInr(preview.total_inr)}</strong>, which exceeds
                  ₹2,000.
                </span>
              </span>
            </label>
          )}

          {error && (
            <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
              {error.message}
            </div>
          )}

          <p className="font-mono text-[11px] text-stone-400">
            Confirmation ref: {preview.confirmation_id}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#E7E3DC] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#E7E3DC] px-4 py-2.5 text-sm font-semibold text-[#57534E] transition hover:bg-[#F2EEE7]"
          >
            Cancel
          </button>

          {needsRefresh ? (
            <button
              type="button"
              disabled={refreshing}
              onClick={handleRefresh}
              className="inline-flex items-center gap-2 rounded-xl bg-[#141413] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-stone-800 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
              />
              Refresh preview
            </button>
          ) : (
            <button
              type="button"
              disabled={!canSubmit}
              onClick={handlePlaceOrder}
              className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm shadow-orange-600/20 transition hover:bg-orange-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {submitting
                ? "Placing order…"
                : `Confirm & place · ${formatInr(preview.total_inr)}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
