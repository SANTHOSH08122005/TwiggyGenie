"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LogOut,
  MapPin,
  MessageSquareText,
  Package,
  ShoppingBag,
  UserCircle2,
} from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { formatDietLabel, type ClientUserProfile } from "@/lib/client-types";

export function AppHeader({
  user,
  cartCount = 0,
  onOpenCart,
}: {
  user: ClientUserProfile | null;
  cartCount?: number;
  onOpenCart?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  const navItems = [
    { href: "/chat", label: "Genie Chat", icon: MessageSquareText },
    { href: "/orders", label: "Orders", icon: Package },
    { href: "/profile", label: "Profile", icon: UserCircle2 },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-[#E7E3DC] bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <BrandLogo href="/chat" />
          {user && (
            <div className="hidden items-center gap-2 rounded-full border border-[#E7E3DC] bg-[#FAF8F5] px-3 py-1 text-xs font-medium text-[#57534E] md:flex">
              <MapPin className="h-3.5 w-3.5 text-orange-600" />
              <span className="text-[#141413]">{user.city}</span>
              <span className="text-[#D6D1C7]">•</span>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                {formatDietLabel(user.diet)}
              </span>
              {user.allergens.length > 0 && (
                <>
                  <span className="text-[#D6D1C7]">•</span>
                  <span className="text-amber-700">
                    Avoid: {user.allergens.join(", ")}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        <nav className="flex items-center gap-1 sm:gap-2">
          {navItems.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname?.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
                  active
                    ? "bg-orange-50 text-orange-700"
                    : "text-[#57534E] hover:bg-[#F2EEE7] hover:text-[#141413]"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span className="hidden sm:inline">{label}</span>
              </Link>
            );
          })}

          {onOpenCart && (
            <button
              type="button"
              onClick={onOpenCart}
              className="relative inline-flex items-center gap-1.5 rounded-xl border border-[#E7E3DC] bg-white px-3 py-2 text-sm font-medium text-[#141413] transition hover:bg-[#F2EEE7] xl:hidden"
              aria-label="Open cart"
            >
              <ShoppingBag className="h-4 w-4 text-orange-600" />
              {cartCount > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-orange-600 px-1 text-[11px] font-bold text-white">
                  {cartCount}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={handleLogout}
            className="ml-1 inline-flex items-center gap-1.5 rounded-xl border border-[#E7E3DC] px-3 py-2 text-sm font-medium text-[#57534E] transition hover:bg-[#F2EEE7] hover:text-[#141413]"
            title="Sign out"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden md:inline">Sign out</span>
          </button>
        </nav>
      </div>
    </header>
  );
}
