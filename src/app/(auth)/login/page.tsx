"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowRight, Lock, Mail, ShieldCheck } from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? "Sign in failed.");
        return;
      }
      router.push("/chat");
    } catch {
      setError("Network error while signing in. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-[#FAF8F5] lg:grid-cols-2">
      {/* Editorial photo side panel */}
      <div className="relative hidden overflow-hidden bg-[#141413] lg:flex lg:flex-col lg:justify-between lg:p-12">
        <img
          src="/images/biryani-feast.jpg"
          alt="Aromatic saffron biryani in a stoneware handi"
          className="absolute inset-0 h-full w-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#141413]/95 via-[#141413]/55 to-[#141413]/65" />
        <div className="relative">
          <BrandLogo href="/" inverted />
        </div>
        <div className="relative max-w-md">
          <p className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold text-orange-300 backdrop-blur-sm">
            <ShieldCheck className="h-3.5 w-3.5" />
            Protected dietary preferences
          </p>
          <h2 className="mt-4 text-3xl font-extrabold leading-tight text-white">
            Welcome back to effortless, worry-free ordering.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-stone-300">
            Your saved diet, allergen exclusions, delivery address, and order
            history are ready for Genie as soon as you sign in.
          </p>
        </div>
      </div>

      {/* Spacious form side */}
      <div className="flex flex-col justify-center px-6 py-12 sm:px-12 lg:px-16">
        <div className="mx-auto w-full max-w-md">
          <div className="mb-8 lg:hidden">
            <BrandLogo href="/" />
          </div>

          <h1 className="text-3xl font-extrabold tracking-tight text-[#141413]">
            Sign in
          </h1>
          <p className="mt-2 text-sm text-[#57534E]">
            Continue to Genie Chat, your live cart, and order tracker.
          </p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            <div>
              <label
                className="block text-sm font-semibold text-[#141413]"
                htmlFor="email"
              >
                Email address
              </label>
              <div className="relative mt-1.5">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-[#E7E3DC] bg-white py-3 pl-10 pr-4 text-sm text-[#141413] outline-none transition placeholder:text-stone-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                />
              </div>
            </div>

            <div>
              <label
                className="block text-sm font-semibold text-[#141413]"
                htmlFor="password"
              >
                Password
              </label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  id="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-[#E7E3DC] bg-white py-3 pl-10 pr-4 text-sm text-[#141413] outline-none transition placeholder:text-stone-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/15"
                />
              </div>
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
              {submitting ? "Signing in..." : "Sign in"}
              {!submitting && <ArrowRight className="h-4 w-4" />}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-[#57534E]">
            New to Twiggy Genie?{" "}
            <Link
              href="/signup"
              className="font-semibold text-orange-600 hover:underline"
            >
              Create your account
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
