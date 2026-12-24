import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  MapPin,
  ShieldCheck,
  Sparkles,
  UtensilsCrossed,
} from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { DATASET_CITIES } from "@/lib/constants";

export default function HomePage() {
  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#141413]">
      {/* Sticky full-width navbar */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#141413]/85 backdrop-blur-md">
        <div className="mx-auto flex h-18 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <BrandLogo href="/" inverted />
          <nav className="hidden items-center gap-8 text-sm font-medium text-stone-300 md:flex">
            <a href="#highlights" className="transition hover:text-white">
              Highlights
            </a>
            <a href="#how-it-works" className="transition hover:text-white">
              How it works
            </a>
            <a href="#cities" className="transition hover:text-white">
              Cities
            </a>
          </nav>
          <div className="flex items-center gap-3">
            <Link
              href="/login"
              className="rounded-xl px-4 py-2 text-sm font-semibold text-white/90 transition hover:bg-white/10 hover:text-white"
            >
              Sign in
            </Link>
            <Link
              href="/signup"
              className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-sm font-semibold text-white shadow-sm shadow-orange-600/30 transition hover:bg-orange-500"
            >
              Order with Genie
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </header>

      {/* Full-width editorial hero */}
      <section className="relative overflow-hidden bg-[#141413]">
        <img
          src="/images/hero-spread.jpg"
          alt="Curated Indian feast featuring masala dosa, butter paneer, garlic naan, and saffron biryani"
          className="absolute inset-0 h-full w-full object-cover object-center opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#141413]/95 via-[#141413]/75 to-[#141413]/35" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-12 lg:px-8 lg:py-28">
          <div className="lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-orange-400/30 bg-orange-500/15 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-orange-300 backdrop-blur-sm">
              <Sparkles className="h-3.5 w-3.5" />
              AI-assisted ordering built around your plate
            </div>
            <h1 className="mt-6 text-4xl font-extrabold leading-[1.08] tracking-tight text-white sm:text-5xl lg:text-6xl">
              Cravings, understood.{" "}
              <span className="text-orange-400">Ordered safely</span> in
              seconds.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-stone-200 sm:text-lg">
              Tell Genie what you feel like eating. Browse 120 local restaurants
              and 3,000 dishes filtered strictly by your diet and allergies, review
              transparent estimated fees and ETAs, and confirm every order before
              it goes to the kitchen.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <Link
                href="/chat"
                className="inline-flex items-center gap-2 rounded-2xl bg-orange-600 px-6 py-3.5 text-sm font-bold text-white shadow-lg shadow-orange-600/30 transition hover:bg-orange-500"
              >
                Start ordering now
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/signup"
                className="inline-flex items-center gap-2 rounded-2xl border border-white/25 bg-white/10 px-6 py-3.5 text-sm font-semibold text-white backdrop-blur-sm transition hover:bg-white/20"
              >
                Create free account
              </Link>
            </div>
            <div className="mt-9 flex flex-wrap items-center gap-6 text-sm text-stone-300">
              <span className="inline-flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                Verified diet &amp; allergen checks
              </span>
              <span className="inline-flex items-center gap-2">
                <Clock className="h-4 w-4 text-orange-400" />
                Live order tracking
              </span>
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-amber-400" />
                No surprise checkouts
              </span>
            </div>
          </div>

          {/* Interactive preview card */}
          <div className="lg:col-span-5">
            <div className="rounded-3xl border border-white/15 bg-white/95 p-5 shadow-2xl backdrop-blur-xl sm:p-6">
              <div className="flex items-center justify-between border-b border-[#E7E3DC] pb-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-orange-600 text-white">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-[#141413]">Genie</p>
                    <p className="text-xs text-[#57534E]">Bengaluru · Veg · No Peanut</p>
                  </div>
                </div>
                <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                  Ready
                </span>
              </div>

              <div className="mt-4 space-y-3 text-sm">
                <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-[#141413] px-4 py-2.5 text-white">
                  Spicy South Indian veg dinner under ₹400, delivered fast.
                </div>
                <div className="max-w-[92%] rounded-2xl rounded-bl-md border border-[#E7E3DC] bg-[#FAF8F5] px-4 py-3 text-[#141413]">
                  <p className="font-semibold">Found 4 safe matches nearby</p>
                  <div className="mt-2 rounded-xl border border-[#E7E3DC] bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">Mysore Masala Dosa</span>
                      <span className="font-bold text-orange-600">₹343</span>
                    </div>
                    <p className="mt-1 text-xs text-[#57534E]">
                      Chaat Hub 1 · Est. delivery ~26 min (not guaranteed) · Veg
                    </p>
                  </div>
                  <p className="mt-2 text-xs text-[#57534E]">
                    Ready to preview before placing?
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Highlights strip */}
      <section id="highlights" className="mx-auto max-w-7xl px-4 py-18 sm:px-6 lg:px-8">
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
          {[
            {
              icon: ShieldCheck,
              title: "Safety enforced in code",
              body: "Veg, Jain, Eggetarian, Non-Veg, and allergen exclusions are enforced by the backend on every menu, cart, and order step.",
              accent: "bg-emerald-50 text-emerald-700",
            },
            {
              icon: CheckCircle2,
              title: "Preview before every order",
              body: "Every order generates a clear breakdown with an expiring confirmation. High-value orders above ₹2,000 require separate approval.",
              accent: "bg-orange-50 text-orange-700",
            },
            {
              icon: Clock,
              title: "Transparent estimates",
              body: "Delivery fees and arrival times are itemized up front and always clearly labelled as estimates — never false guarantees.",
              accent: "bg-amber-50 text-amber-700",
            },
            {
              icon: UtensilsCrossed,
              title: "Live cart & tracking",
              body: "Edit quantities or remove dishes in your side panel anytime. Genie stays in sync and tracks every order from kitchen to door.",
              accent: "bg-stone-100 text-stone-800",
            },
          ].map(({ icon: Icon, title, body, accent }) => (
            <div
              key={title}
              className="rounded-3xl border border-[#E7E3DC] bg-white p-6 transition hover:-translate-y-0.5 hover:shadow-md"
            >
              <span className={`inline-flex h-11 w-11 items-center justify-center rounded-2xl ${accent}`}>
                <Icon className="h-5 w-5" />
              </span>
              <h3 className="mt-4 text-lg font-bold text-[#141413]">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-[#57534E]">{body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Editorial food photography showcase */}
      <section className="mx-auto max-w-7xl px-4 pb-18 sm:px-6 lg:px-8">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-orange-600">
              Curated menus
            </p>
            <h2 className="mt-1.5 text-3xl font-extrabold tracking-tight text-[#141413]">
              From crisp morning dosas to slow-cooked biryani
            </h2>
          </div>
          <Link
            href="/signup"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-orange-600 transition hover:text-orange-700"
          >
            Explore with Genie
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <article className="group overflow-hidden rounded-3xl border border-[#E7E3DC] bg-white shadow-sm">
            <div className="aspect-[16/10] overflow-hidden">
              <img
                src="/images/south-indian.jpg"
                alt="Golden Mysore masala dosa, fluffy idlis, medu vada, sambar, and fresh chutneys"
                className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
              />
            </div>
            <div className="p-6 sm:p-7">
              <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                South Indian &amp; Jain-friendly options
              </span>
              <h3 className="mt-3 text-xl font-bold text-[#141413]">
                Comfort classics, filtered for your diet
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#57534E]">
                Ask for crisp Mysore masala dosa, mild idli sambar, or quick
                snacks under ₹300 — Genie checks spice levels, prep times, and
                allergen tags automatically.
              </p>
            </div>
          </article>

          <article className="group overflow-hidden rounded-3xl border border-[#E7E3DC] bg-white shadow-sm">
            <div className="aspect-[16/10] overflow-hidden">
              <img
                src="/images/biryani-feast.jpg"
                alt="Steaming saffron biryani in a stoneware handi with raita and rich gravy"
                className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
              />
            </div>
            <div className="p-6 sm:p-7">
              <span className="rounded-full bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-700">
                Biryani, North Indian &amp; group meals
              </span>
              <h3 className="mt-3 text-xl font-bold text-[#141413]">
                Big flavours with budget guardrails
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#57534E]">
                Ordering for one or planning a team feast? Genie tracks your
                default budget, itemizes estimated delivery fees, and asks for
                extra approval on orders above ₹2,000.
              </p>
            </div>
          </article>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="border-y border-[#E7E3DC] bg-white py-18">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-widest text-orange-600">
              How it works
            </p>
            <h2 className="mt-1.5 text-3xl font-extrabold tracking-tight text-[#141413]">
              Three simple steps from craving to doorstep
            </h2>
          </div>

          <div className="mt-10 grid gap-8 md:grid-cols-3">
            {[
              {
                step: "01",
                title: "Set your profile once",
                desc: "Save your delivery city, address, diet preference, allergens to avoid, and default meal budget.",
              },
              {
                step: "02",
                title: "Chat naturally with Genie",
                desc: "Search restaurants, ask for spice or budget tweaks, swap dishes, and see live cart updates side by side.",
              },
              {
                step: "03",
                title: "Preview, confirm & track live",
                desc: "Review an itemized preview with estimated ETA and fees, confirm explicitly, and watch real-time order updates.",
              },
            ].map((item) => (
              <div key={item.step} className="relative rounded-3xl bg-[#FAF8F5] p-7">
                <span className="text-3xl font-extrabold text-orange-600/30">
                  {item.step}
                </span>
                <h3 className="mt-3 text-lg font-bold text-[#141413]">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[#57534E]">
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Cities bar */}
      <section id="cities" className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="flex flex-col items-start justify-between gap-6 rounded-3xl bg-[#141413] p-8 text-white sm:p-10 lg:flex-row lg:items-center">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-orange-400">
              <MapPin className="h-3.5 w-3.5" />
              Now serving 6 cities
            </div>
            <h2 className="mt-2 text-2xl font-extrabold sm:text-3xl">
              120 restaurants. 3,000 dishes. Ready when you are.
            </h2>
            <div className="mt-4 flex flex-wrap gap-2">
              {DATASET_CITIES.map((city) => (
                <span
                  key={city}
                  className="rounded-full border border-white/15 bg-white/10 px-3.5 py-1 text-xs font-medium text-stone-200"
                >
                  {city}
                </span>
              ))}
            </div>
          </div>
          <Link
            href="/signup"
            className="inline-flex shrink-0 items-center gap-2 rounded-2xl bg-orange-600 px-6 py-3.5 text-sm font-bold text-white transition hover:bg-orange-500"
          >
            Create your account
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>

      <footer className="border-t border-[#E7E3DC] bg-white py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 text-xs text-[#57534E] sm:flex-row sm:px-6 lg:px-8">
          <BrandLogo href="/" />
          <p>
            Delivery fees and ETAs are estimates only and not guaranteed. Always
            verify severe allergies directly with the restaurant.
          </p>
        </div>
      </footer>
    </div>
  );
}
