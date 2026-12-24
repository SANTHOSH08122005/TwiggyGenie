"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Clock,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";
import {
  formatInr,
  type ClientCartSnapshot,
  type ClientOrderPreview,
} from "@/lib/client-types";
import { OrderPreviewModal } from "@/components/cart/OrderPreviewModal";

export function CartPanel({
  cart,
  loading,
  onCartChanged,
  onOrderPlaced,
  onCloseMobile,
}: {
  cart: ClientCartSnapshot | null;
  loading: boolean;
  onCartChanged: () => Promise<void>;
  onOrderPlaced: (orderId: string) => void;
  onCloseMobile?: () => void;
}) {
  const [busyDishId, setBusyDishId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [preview, setPreview] = useState<ClientOrderPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function updateQuantity(dishId: string, nextQty: number) {
    setBusyDishId(dishId);
    setError(null);
    try {
      const res = await fetch(`/api/cart/items/${dishId}`, {
        method: nextQty <= 0 ? "DELETE" : "PATCH",
        headers:
          nextQty > 0 ? { "content-type": "application/json" } : undefined,
        body: nextQty > 0 ? JSON.stringify({ quantity: nextQty }) : undefined,
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? "Could not update cart item.");
        return;
      }
      await onCartChanged();
    } catch {
      setError("Network error while updating cart.");
    } finally {
      setBusyDishId(null);
    }
  }

  async function handleClear() {
    setClearing(true);
    setError(null);
    try {
      const res = await fetch("/api/cart", { method: "DELETE" });
      if (!res.ok) {
        setError("Could not clear cart.");
        return;
      }
      await onCartChanged();
    } catch {
      setError("Network error while clearing cart.");
    } finally {
      setClearing(false);
    }
  }

  async function handlePreview(addressOverride?: string) {
    setPreviewLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/orders/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          addressOverride ? { delivery_address: addressOverride } : {}
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? "Could not generate order preview.");
        return;
      }
      setPreview(data as ClientOrderPreview);
      await onCartChanged();
    } catch {
      setError("Network error while preparing order preview.");
    } finally {
      setPreviewLoading(false);
    }
  }

  const itemCount =
    cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;

  return (
    <aside className="flex h-full flex-col bg-white">
      <div className="flex items-center justify-between border-b border-[#E7E3DC] px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
            <ShoppingBag className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-[#141413]">Your Cart</h2>
            <p className="text-xs text-[#57534E]">
              {itemCount === 0
                ? "Empty"
                : `${itemCount} item${itemCount === 1 ? "" : "s"}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {cart && !cart.is_empty && (
            <button
              type="button"
              disabled={clearing}
              onClick={handleClear}
              className="rounded-lg px-2 py-1 text-xs font-medium text-stone-500 transition hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
            >
              Clear
            </button>
          )}
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="rounded-lg p-1 text-stone-400 hover:bg-[#F2EEE7] hover:text-[#141413] xl:hidden"
              aria-label="Close cart"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      {cart && !cart.is_empty && cart.recipient?.type === "other" && (
        <div className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs font-medium text-amber-900">
          Ordering for{" "}
          <span className="font-bold">
            {cart.recipient.name ?? "someone else"}
          </span>{" "}
          · {cart.recipient.diet} ·{" "}
          {cart.recipient.allergens.length > 0
            ? `avoid: ${cart.recipient.allergens.join(", ")}`
            : cart.recipient.allergies_confirmed
              ? "no allergies confirmed"
              : "allergies unconfirmed"}
        </div>
      )}

      <div className="nice-scroll flex-1 overflow-y-auto px-5 py-4">
        {loading && !cart ? (
          <div className="space-y-3">
            <div className="h-12 animate-pulse rounded-xl bg-[#F2EEE7]" />
            <div className="h-16 animate-pulse rounded-xl bg-[#F2EEE7]" />
            <div className="h-16 animate-pulse rounded-xl bg-[#F2EEE7]" />
          </div>
        ) : !cart || cart.is_empty ? (
          <div className="flex flex-col items-center justify-center py-14 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FAF8F5] text-stone-400">
              <ShoppingBag className="h-7 w-7" />
            </span>
            <p className="mt-4 text-sm font-bold text-[#141413]">
              Your cart is empty
            </p>
            <p className="mt-1 max-w-[220px] text-xs leading-relaxed text-[#57534E]">
              Ask Genie to search restaurants and add safe dishes that match your
              diet and budget.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Restaurant info */}
            {cart.restaurant && (
              <div className="rounded-2xl border border-[#E7E3DC] bg-[#FAF8F5] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-bold text-[#141413]">
                    {cart.restaurant.name}
                  </p>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      cart.restaurant.is_open
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-red-50 text-red-700"
                    }`}
                  >
                    {cart.restaurant.is_open ? "Open" : "Closed"}
                  </span>
                </div>
                <p className="mt-1 flex items-center gap-1.5 text-xs text-[#57534E]">
                  <Clock className="h-3.5 w-3.5 text-orange-600" />
                  Est. ~{cart.estimated_eta_minutes} min{" "}
                  <span className="text-stone-400">(estimate)</span>
                </p>
              </div>
            )}

            {/* Safety warnings */}
            {cart.safety_warnings.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                {cart.safety_warnings.map((w, idx) => (
                  <p key={idx} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}

            {/* Cart items */}
            <ul className="space-y-3">
              {cart.items.map((item) => {
                const busy = busyDishId === item.dish_id;
                return (
                  <li
                    key={item.dish_id}
                    className="rounded-2xl border border-[#E7E3DC] bg-white p-3.5 transition"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${
                              item.veg_type === "veg"
                                ? "bg-emerald-600"
                                : item.veg_type === "egg"
                                  ? "bg-amber-500"
                                  : "bg-red-600"
                            }`}
                            title={item.veg_type}
                          />
                          <p className="truncate text-sm font-semibold text-[#141413]">
                            {item.name}
                          </p>
                        </div>
                        <p className="mt-0.5 text-xs text-[#57534E]">
                          {formatInr(item.unit_price)} · {item.dish_id}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => updateQuantity(item.dish_id, 0)}
                        className="rounded-lg p-1 text-stone-400 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                        aria-label={`Remove ${item.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-3 flex items-center justify-between">
                      <div className="inline-flex items-center rounded-xl border border-[#E7E3DC] bg-[#FAF8F5]">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            updateQuantity(item.dish_id, item.quantity - 1)
                          }
                          className="p-1.5 text-[#57534E] transition hover:text-[#141413] disabled:opacity-40"
                          aria-label={`Decrease quantity of ${item.name}`}
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-7 text-center text-xs font-bold text-[#141413]">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={busy || item.quantity >= 50}
                          onClick={() =>
                            updateQuantity(item.dish_id, item.quantity + 1)
                          }
                          className="p-1.5 text-[#57534E] transition hover:text-[#141413] disabled:opacity-40"
                          aria-label={`Increase quantity of ${item.name}`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <span className="text-sm font-bold text-[#141413]">
                        {formatInr(item.line_total)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Budget / High-value alerts */}
            {cart.exceeds_high_value_threshold && (
              <div className="rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-medium text-orange-900">
                Total exceeds ₹2,000 — separate explicit approval is required at
                checkout.
              </div>
            )}
            {cart.exceeds_user_budget && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                This cart exceeds your saved default meal budget.
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-700">
            {error}
          </div>
        )}
      </div>

      {/* Footer summary & Preview CTA */}
      {cart && !cart.is_empty && (
        <div className="border-t border-[#E7E3DC] bg-[#FAF8F5] px-5 py-4">
          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-[#57534E]">
              <span>Subtotal</span>
              <span className="font-semibold text-[#141413]">
                {formatInr(cart.subtotal_inr)}
              </span>
            </div>
            <div className="flex justify-between text-[#57534E]">
              <span>Est. delivery fee</span>
              <span className="font-semibold text-[#141413]">
                {formatInr(cart.delivery_fee_inr)}
              </span>
            </div>
            <div className="flex justify-between border-t border-[#E7E3DC] pt-2 text-sm font-extrabold text-[#141413]">
              <span>Estimated total</span>
              <span>{formatInr(cart.total_inr)}</span>
            </div>
          </div>
          <p className="mt-1.5 text-[11px] text-[#57534E]">
            ETA &amp; delivery fees are estimates, not guaranteed.
          </p>
          <button
            type="button"
            disabled={previewLoading || !cart.restaurant?.is_open}
            onClick={() => handlePreview()}
            className="mt-3.5 w-full rounded-xl bg-orange-600 px-4 py-3 text-sm font-bold text-white shadow-sm shadow-orange-600/20 transition hover:bg-orange-500 disabled:cursor-not-allowed disabled:opacity-55"
          >
            {previewLoading
              ? "Preparing preview…"
              : `Preview & checkout · ${formatInr(cart.total_inr)}`}
          </button>
        </div>
      )}

      {preview && (
        <OrderPreviewModal
          preview={preview}
          onClose={() => setPreview(null)}
          onRefreshPreview={handlePreview}
          onOrderPlaced={(orderId) => {
            setPreview(null);
            void onCartChanged();
            onOrderPlaced(orderId);
          }}
        />
      )}
    </aside>
  );
}
