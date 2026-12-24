"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight, Package, RefreshCw } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { OrderCard } from "@/components/orders/OrderCard";
import type { ClientOrderSummary, ClientUserProfile } from "@/lib/client-types";

export default function OrdersPage() {
  const router = useRouter();
  const [user, setUser] = useState<ClientUserProfile | null>(null);
  const [orders, setOrders] = useState<ClientOrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadAll() {
    setError(null);
    try {
      const [profileRes, ordersRes] = await Promise.all([
        fetch("/api/profile"),
        fetch("/api/orders"),
      ]);
      if (profileRes.status === 401 || ordersRes.status === 401) {
        router.replace("/login");
        return;
      }
      if (profileRes.ok) {
        setUser((await profileRes.json()).user as ClientUserProfile);
      }
      if (ordersRes.ok) {
        const data = await ordersRes.json();
        setOrders((data.orders ?? []) as ClientOrderSummary[]);
      } else {
        setError("Failed to load orders.");
      }
    } catch {
      setError("Network error while loading orders.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen bg-[#FAF8F5]">
      <AppHeader user={user} />

      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight text-[#141413]">
              Your orders
            </h1>
            <p className="mt-1 text-sm text-[#57534E]">
              Live order tracking updates automatically. ETAs shown are estimates
              and not guaranteed.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-2 rounded-xl border border-[#E7E3DC] bg-white px-4 py-2 text-sm font-semibold text-[#141413] transition hover:bg-[#F2EEE7]"
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </button>
        </div>

        {error && (
          <div className="mb-6 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {loading ? (
          <div className="space-y-4">
            <div className="h-48 animate-pulse rounded-3xl bg-white" />
            <div className="h-48 animate-pulse rounded-3xl bg-white" />
          </div>
        ) : orders.length === 0 ? (
          <div className="flex flex-col items-center rounded-3xl border border-[#E7E3DC] bg-white px-6 py-16 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#FAF8F5] text-stone-400">
              <Package className="h-8 w-8" />
            </span>
            <h2 className="mt-5 text-xl font-bold text-[#141413]">
              No orders yet
            </h2>
            <p className="mt-1.5 max-w-md text-sm text-[#57534E]">
              Start a conversation with Genie to explore restaurants and place
              your first safe, previewed order.
            </p>
            <Link
              href="/chat"
              className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-orange-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-orange-500"
            >
              Order with Genie
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        ) : (
          <div className="space-y-5">
            {orders.map((order) => (
              <OrderCard key={order.order_id} initialOrder={order} />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
