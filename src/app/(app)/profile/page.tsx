"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import {
  Check,
  Copy,
  KeyRound,
  Save,
  ShieldAlert,
} from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { DATASET_ALLERGENS, DATASET_CITIES, DIET_VALUES } from "@/lib/constants";
import { formatDietLabel, type ClientUserProfile } from "@/lib/client-types";

export default function ProfilePage() {
  const router = useRouter();
  const [user, setUser] = useState<ClientUserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState<(typeof DATASET_CITIES)[number]>("Bengaluru");
  const [diet, setDiet] = useState<(typeof DIET_VALUES)[number]>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [customAllergen, setCustomAllergen] = useState("");
  const [defaultBudget, setDefaultBudget] = useState("");

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/profile")
      .then(async (res) => {
        if (res.status === 401) {
          router.replace("/login");
          return;
        }
        const data = await res.json();
        if (!res.ok) {
          setError(data?.error?.message ?? "Failed to load profile.");
          return;
        }
        const u = data.user as ClientUserProfile;
        setUser(u);
        setName(u.name ?? "");
        setAddress(u.address ?? "");
        setCity(
          (DATASET_CITIES.includes(u.city as (typeof DATASET_CITIES)[number])
            ? u.city
            : "Bengaluru") as (typeof DATASET_CITIES)[number]
        );
        setDiet(u.diet);
        setAllergens(u.allergens);
        setDefaultBudget(u.default_budget != null ? String(u.default_budget) : "");
      })
      .catch(() => setError("Network error while loading profile."))
      .finally(() => setLoading(false));
  }, [router]);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  function addCustomAllergen() {
    const cleaned = customAllergen.trim().toLowerCase();
    if (!cleaned) return;
    if (!allergens.includes(cleaned)) {
      setAllergens((prev) => [...prev, cleaned]);
    }
    setCustomAllergen("");
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSaveMessage(null);
    try {
      const budgetTrimmed = defaultBudget.trim();
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim() || null,
          address: address.trim(),
          city,
          diet,
          allergens,
          defaultBudget: budgetTrimmed ? Number(budgetTrimmed) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? "Failed to save profile.");
        return;
      }
      setUser(data.user as ClientUserProfile);
      setAllergens((data.user as ClientUserProfile).allergens);
      setSaveMessage(
        "Preferences saved. Any pending order previews were invalidated if your diet, allergens, or address changed."
      );
    } catch {
      setError("Network error while saving profile.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRotateToken() {
    setError(null);
    setCopied(false);
    const res = await fetch("/api/profile/token", { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message ?? "Could not rotate bearer token.");
      return;
    }
    setNewToken(data.token);
  }

  async function handleCopy() {
    if (!newToken) return;
    await navigator.clipboard.writeText(newToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="min-h-screen bg-[#FAF8F5]">
      <AppHeader user={user} />

      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="mb-8">
          <h1 className="text-3xl font-extrabold tracking-tight text-[#141413]">
            Profile &amp; Preferences
          </h1>
          <p className="mt-1 text-sm text-[#57534E]">
            {user?.email ?? "Manage your delivery address, dietary rules, and allergens."}
          </p>
        </div>

        {loading ? (
          <div className="h-96 animate-pulse rounded-3xl bg-white" />
        ) : (
          <div className="space-y-6">
            {user && user.unverified_allergens.length > 0 && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div>
                  <p className="font-bold">Allergen safety limitation</p>
                  <p className="mt-0.5 text-xs leading-relaxed">
                    Allergen(s){" "}
                    <strong>{user.unverified_allergens.join(", ")}</strong> are
                    not tracked in our restaurant dataset allergen taxonomy. An
                    empty allergen list never proves a dish is free from them —
                    please verify ingredients directly with the restaurant.
                  </p>
                </div>
              </div>
            )}

            <form
              onSubmit={handleSave}
              className="space-y-6 rounded-3xl border border-[#E7E3DC] bg-white p-6 shadow-sm sm:p-8"
            >
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label className="block text-sm font-semibold text-[#141413]" htmlFor="p-name">
                    Name
                  </label>
                  <input
                    id="p-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-[#E7E3DC] bg-[#FAF8F5] px-3.5 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-[#141413]" htmlFor="p-budget">
                    Default meal budget (₹)
                  </label>
                  <input
                    id="p-budget"
                    type="number"
                    min={1}
                    placeholder="No limit"
                    value={defaultBudget}
                    onChange={(e) => setDefaultBudget(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-[#E7E3DC] bg-[#FAF8F5] px-3.5 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
                  />
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-sm font-semibold text-[#141413]" htmlFor="p-address">
                    Delivery address
                  </label>
                  <input
                    id="p-address"
                    type="text"
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-[#E7E3DC] bg-[#FAF8F5] px-3.5 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-[#141413]" htmlFor="p-city">
                    City
                  </label>
                  <select
                    id="p-city"
                    value={city}
                    onChange={(e) =>
                      setCity(e.target.value as (typeof DATASET_CITIES)[number])
                    }
                    className="mt-1.5 w-full rounded-xl border border-[#E7E3DC] bg-[#FAF8F5] px-3 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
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
                            ? "border-orange-600 bg-orange-600 text-white"
                            : "border-[#E7E3DC] bg-[#FAF8F5] text-[#57534E] hover:bg-[#F2EEE7]"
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
                  {Array.from(new Set([...DATASET_ALLERGENS, ...allergens])).map(
                    (item) => {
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
                    }
                  )}
                </div>

                <div className="mt-3 flex gap-2">
                  <input
                    type="text"
                    placeholder="Add another allergen (e.g. fish)"
                    value={customAllergen}
                    onChange={(e) => setCustomAllergen(e.target.value)}
                    className="max-w-xs flex-1 rounded-xl border border-[#E7E3DC] bg-[#FAF8F5] px-3 py-2 text-xs outline-none focus:border-orange-500 focus:bg-white"
                  />
                  <button
                    type="button"
                    onClick={addCustomAllergen}
                    className="rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2 text-xs font-semibold text-[#141413] hover:bg-[#F2EEE7]"
                  >
                    Add
                  </button>
                </div>
              </div>

              {saveMessage && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
                  {saveMessage}
                </div>
              )}
              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm shadow-orange-600/20 transition hover:bg-orange-500 disabled:opacity-60"
              >
                <Save className="h-4 w-4" />
                {saving ? "Saving…" : "Save preferences"}
              </button>
            </form>

            {/* Connected MCP client token section */}
            <section className="rounded-3xl border border-[#E7E3DC] bg-white p-6 shadow-sm sm:p-8">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FAF8F5] text-[#141413]">
                  <KeyRound className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-base font-bold text-[#141413]">
                    External MCP access token
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
                    Connect external MCP clients such as Claude Desktop, Cursor,
                    or MCP Inspector to <code>/mcp</code>. Tokens are stored only
                    as SHA-256 hashes — rotate to generate a new token (shown once).
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleRotateToken}
                className="mt-4 rounded-xl bg-[#141413] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-stone-800"
              >
                Generate new MCP token
              </button>

              {newToken && (
                <div className="mt-4 rounded-2xl border border-[#E7E3DC] bg-[#FAF8F5] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#57534E]">
                      Copy now — this token will not be shown again:
                    </p>
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E7E3DC] bg-white px-2.5 py-1 text-xs font-semibold text-[#141413] hover:bg-[#F2EEE7]"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                  <code className="mt-2 block break-all rounded-lg bg-white p-2.5 font-mono text-xs text-[#141413]">
                    {newToken}
                  </code>
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
