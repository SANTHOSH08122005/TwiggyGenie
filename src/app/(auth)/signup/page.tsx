"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowRight, Check, ShieldAlert, Sparkles } from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { DATASET_ALLERGENS, DATASET_CITIES, DIET_VALUES } from "@/lib/constants";
import { formatDietLabel } from "@/lib/client-types";

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState<(typeof DATASET_CITIES)[number]>("Bengaluru");
  const [diet, setDiet] = useState<(typeof DIET_VALUES)[number]>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [defaultBudget, setDefaultBudget] = useState("500");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const budgetNum = defaultBudget.trim() ? Number(defaultBudget) : undefined;
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim() || undefined,
          email,
          password,
          address,
          city,
          diet,
          allergens,
          ...(budgetNum ? { defaultBudget: budgetNum } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? "Could not create account.");
        return;
      }
      router.push("/chat");
    } catch {
      setError("Network error while creating your account.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-[#FAF8F5] lg:grid-cols-12">
      {/* Editorial side panel */}
      <div className="relative hidden overflow-hidden bg-[#141413] lg:col-span-5 lg:flex lg:flex-col lg:justify-between lg:p-12">
        <img
          src="/images/south-indian.jpg"
          alt="Freshly made South Indian masala dosa, idli, and medu vada"
          className="absolute inset-0 h-full w-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#141413]/95 via-[#141413]/55 to-[#141413]/65" />
        <div className="relative">
          <BrandLogo href="/" inverted />
        </div>
        <div className="relative max-w-sm">
          <p className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold text-orange-300 backdrop-blur-sm">
            <Sparkles className="h-3.5 w-3.5" />
            Personalized from your very first bite
          </p>
          <h2 className="mt-4 text-3xl font-extrabold leading-tight text-white">
            Tell us what matters. Genie handles the rest.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-stone-300">
            Your diet and allergen preferences are enforced automatically across
            every restaurant search, menu view, cart addition, and checkout.
          </p>
        </div>
      </div>

      {/* Onboarding form */}
      <div className="flex flex-col justify-center px-6 py-10 sm:px-10 lg:col-span-7 lg:px-16">
        <div className="mx-auto w-full max-w-xl">
          <div className="mb-6 lg:hidden">
            <BrandLogo href="/" />
          </div>

          <h1 className="text-3xl font-extrabold tracking-tight text-[#141413]">
            Create your account
          </h1>
          <p className="mt-1.5 text-sm text-[#57534E]">
            Set up your delivery address, dietary preferences, allergens, and
            meal budget.
          </p>

          <form onSubmit={handleSubmit} className="mt-7 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-sm font-semibold text-[#141413]" htmlFor="name">
                  Full name
                </label>
                <input
                  id="name"
                  type="text"
                  placeholder="Aarav Mehta"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#141413]" htmlFor="email">
                  Email address
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-sm font-semibold text-[#141413]" htmlFor="password">
                  Password (min 8 chars)
                </label>
                <input
                  id="password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#141413]" htmlFor="budget">
                  Default meal budget (₹)
                </label>
                <input
                  id="budget"
                  type="number"
                  min={1}
                  placeholder="500"
                  value={defaultBudget}
                  onChange={(e) => setDefaultBudget(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="block text-sm font-semibold text-[#141413]" htmlFor="address">
                  Delivery address
                </label>
                <input
                  id="address"
                  type="text"
                  required
                  placeholder="100 Indiranagar, 12th Main"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#141413]" htmlFor="city">
                  City
                </label>
                <select
                  id="city"
                  value={city}
                  onChange={(e) =>
                    setCity(e.target.value as (typeof DATASET_CITIES)[number])
                  }
                  className="mt-1.5 w-full rounded-xl border border-[#E7E3DC] bg-white px-3 py-2.5 text-sm outline-none transition focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                >
                  {DATASET_CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <span className="block text-sm font-semibold text-[#141413]">
                Dietary preference
              </span>
              <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {DIET_VALUES.map((d) => {
                  const active = diet === d;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDiet(d)}
                      className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
                        active
                          ? "border-orange-600 bg-orange-600 text-white shadow-sm"
                          : "border-[#E7E3DC] bg-white text-[#57534E] hover:border-stone-400 hover:text-[#141413]"
                      }`}
                    >
                      {formatDietLabel(d)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="block text-sm font-semibold text-[#141413]">
                Allergens to avoid
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                {DATASET_ALLERGENS.map((item) => {
                  const active = allergens.includes(item);
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => toggleAllergen(item)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold capitalize transition ${
                        active
                          ? "border-amber-600 bg-amber-50 text-amber-800"
                          : "border-[#E7E3DC] bg-white text-[#57534E] hover:bg-[#F2EEE7]"
                      }`}
                    >
                      {active && <Check className="h-3.5 w-3.5" />}
                      {item.replace("_", " ")}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 flex items-start gap-1.5 text-xs text-[#57534E]">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                Note: fish is not tracked in our restaurant dataset taxonomy —
                you can still add it later in Profile settings for safety
                warnings.
              </p>
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-600 px-5 py-3 text-sm font-bold text-white shadow-sm shadow-orange-600/20 transition hover:bg-orange-500 disabled:opacity-60"
            >
              {submitting ? "Creating account..." : "Create account & start ordering"}
              {!submitting && <ArrowRight className="h-4 w-4" />}
            </button>
          </form>

          <p className="mt-5 text-center text-sm text-[#57534E]">
            Already have an account?{" "}
            <Link
              href="/login"
              className="font-semibold text-orange-600 hover:underline"
            >
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
