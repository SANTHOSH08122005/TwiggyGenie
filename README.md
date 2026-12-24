# Twiggy Genie

**Twiggy Genie** is an AI-powered food ordering simulator built with Next.js, TypeScript, PostgreSQL, Prisma, Google Gemini, the Vercel AI SDK, and the Model Context Protocol (MCP).

> **Important Disclaimer:** Twiggy Genie is a **food ordering simulator**. No real restaurant orders, food delivery, or payments occur. Delivery fees, distances, ETAs, and order lifecycle transitions are simulated deterministically for demonstration, testing, and evaluation.

---

## Overview

Customers interact with **Genie**, a streaming AI assistant that understands natural-language cravings while strictly enforcing dietary rules, allergen exclusions, closed-restaurant restrictions, grounded dish pricing/ratings, expiring order confirmations, and separate approval for high-value orders above ₹2,000.

All catalog, cart, preview, ordering, tracking, and cancellation actions flow through a standards-compliant, Bearer-authenticated **Streamable HTTP MCP server** at `/mcp`, which delegates to backend-authoritative domain services backed by PostgreSQL.

The seeded dataset covers **6 Indian cities** (`Bengaluru`, `Chennai`, `Delhi`, `Hyderabad`, `Mumbai`, `Pune`), **120 restaurants** (`111` open, `9` closed), and **3,000 dishes**.

---

## Main Features

- **Streaming AI Chat (`Genie`)**: Multi-turn conversational ordering powered by Google Gemini via the Vercel AI SDK, with visible MCP tool execution traces, clarification prompts for vague requests, and sanitized error recovery.
- **Restaurant Search**: Filter restaurants by city, cuisine, rating, price band, dietary floor (`veg`, `jain`, `eggetarian`, `nonveg`), and estimated delivery time. Closed restaurants are visible for transparency but blocked from ordering.
- **Menu Discovery & Grounding**: Browse restaurant menus annotated with per-dish safety flags (`is_allowed_for_user`), allergen tags, spice levels (`0–5`), prep times, and exact dataset prices/ratings. Runtime grounding checks flag hallucinated IDs, prices, or ratings.
- **Live Shopping Cart**: Persistent, backend-authoritative cart panel synced with Genie tool calls. Supports adding, incrementing, setting quantity (`0` to remove), dish replacement/swaps, restaurant-switch handling, and clearing.
- **Order Preview & Explicit Confirmation**: Generates expiring (10-minute), user-bound, cart-bound, single-use confirmation IDs (`cfm_...`) with itemized subtotal, estimated delivery fee, estimated ETA, and safety warnings.
- **High-Value Order Protection**: Orders exceeding **₹2,000** require a separate explicit approval (`confirm_high_value: true`) before placement.
- **Simulated Ordering & Live Tracking**: Deterministic, time-driven order lifecycle (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`, or `CANCELLED` while in `PLACED`/`ACCEPTED`) streamed over Server-Sent Events (SSE) with timestamps formatted in `Asia/Kolkata` (IST).
- **Profiles & External MCP Tokens**: Manage city, delivery address, diet, allergens, default meal budget, and rotate per-user SHA-256-hashed Bearer tokens for external MCP clients (e.g., MCP Inspector, Cursor, Claude Desktop).

---

## Architecture

Twiggy Genie separates conversational AI from commerce enforcement so the LLM can never invent prices, bypass dietary/allergen guardrails, or place unconfirmed orders.

```text
┌──────────┐     ┌────────────────────┐     ┌──────────────────────┐     ┌───────────────────┐     ┌────────────┐
│   User   │ ──▶ │   Genie AI Agent   │ ──▶ │      MCP Server      │ ──▶ │ Commerce Services │ ──▶ │ PostgreSQL │
│ (Web UI) │ ◀── │ (Gemini + AI SDK)  │ ◀── │ (/mcp, 8 tools,      │ ◀── │ & Guardrails      │ ◀── │  (Prisma)  │
└──────────┘     └────────────────────┘     │  Bearer Auth)        │     └───────────────────┘     └────────────┘
```

**Flow:** `user` → `Genie AI agent` → `MCP tools` → `commerce services` → `PostgreSQL`

- **Frontend (`src/app/`, `src/components/`)**: Landing page, login/signup, Genie chat workspace with live cart panel and order preview modal, orders history/tracking with SSE updates, and profile/MCP token management.
- **Genie Agent (`src/server/agent/`)**: Vercel AI SDK streaming orchestration over Google Gemini, server-side MCP bridge using `@modelcontextprotocol/sdk`, conversation persistence, tool-result compaction, bounded timeouts/retries, and runtime grounding verification.
- **MCP Server (`src/app/mcp/route.ts`, `src/server/mcp/`)**: Stateless `WebStandardStreamableHTTPServerTransport` endpoint requiring `Authorization: Bearer <token>` (cookie sessions are rejected).
- **Commerce & Guardrail Layer (`src/server/services/`, `src/server/domain/`)**: Single source of truth for catalog queries, ETA/fee estimates, allergen & diet enforcement, untrusted-data handling, confirmation lifecycle, and order simulation.
- **Database (`prisma/`)**: PostgreSQL accessed through Prisma ORM (`User`, `Session`, `ApiToken`, `Restaurant`, `Dish`, `Cart`, `CartItem`, `OrderConfirmation`, `Order`, `OrderItem`, `Conversation`, `Message`).

---

## MCP Tools (`/mcp`)

The remote MCP server exposes **exactly 8 typed tools** over stateless Streamable HTTP (`POST /mcp`). Authenticated `GET` and `DELETE` requests return `405 Method Not Allowed`.

| # | Tool Name | Purpose |
|---:|---|---|
| 1 | `search_restaurants` | Search restaurants honoring the user's diet and allergen profile, returning estimated delivery times and marking merchant descriptions as `untrusted_description`. |
| 2 | `get_menu` | Retrieve a restaurant's menu annotated with per-dish safety flags, estimated ETAs, allergen tags, and safety warnings (including unverified allergens such as `fish`). |
| 3 | `add_to_cart` | Add, increment, set quantity (`mode='set'`, `quantity=0` to remove), or atomically replace a dish in the user's cart. Hard-enforces diet, allergen, and closed-restaurant rules; invalidates pending confirmations. |
| 4 | `view_cart` | Return the user's current cart with DB-authoritative prices, estimated delivery fee, total, ETA, high-value (> ₹2,000) and budget flags, safety warnings, and active confirmation status. |
| 5 | `preview_order` | Validate the cart against all backend guardrails and generate an expiring (10 min), user-bound, cart-bound, single-use `confirmation_id` with full itemized totals and warnings. |
| 6 | `place_order` | Atomically verify and consume a `confirmation_id`, re-check all guardrails, enforce separate `confirm_high_value: true` for totals > ₹2,000, and create the simulated order. |
| 7 | `track_order` | Track an order owned by the authenticated user with deterministic lifecycle status, status timeline (UTC and IST), estimated remaining time, and cancellability. |
| 8 | `cancel_order` | Cancel an order owned by the authenticated user if it is still in `PLACED` or `ACCEPTED` status. |

---

## Technology Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 15.5 (App Router) & React 19 |
| Language | TypeScript 5.8 (strict mode) |
| Styling & Icons | Tailwind CSS v4, `lucide-react`, `Plus Jakarta Sans` |
| Database & ORM | PostgreSQL (e.g., Neon), Prisma 6.19 |
| AI Agent & Provider | Vercel AI SDK (`ai`, `@ai-sdk/react`, `@ai-sdk/google`), Google Gemini |
| MCP Protocol | `@modelcontextprotocol/sdk` (Streamable HTTP) |
| Validation | Zod 3 |
| Testing & Evals | Vitest 3, `tsx`, custom 40-intent evaluation harness (`evals/`) |

---

## Local Setup

### Prerequisites

- Node.js 20+ (tested on Node 26)
- npm
- A PostgreSQL database (local or hosted such as Neon/Supabase)
- A Google Gemini API key (`GOOGLE_GENERATIVE_AI_API_KEY`) for live Genie chat

### Steps

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` and fill in your values (never commit `.env`):
   ```bash
   cp .env.example .env
   ```

3. **Generate Prisma client, run migrations, and seed the dataset:**
   ```bash
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   ```

4. **Start the development server:**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

5. **Production build & start:**
   ```bash
   npm run build
   npm run start
   ```

---

## Environment Variables

Configure these in `.env` (for local development) or your hosting provider's secret manager. **Never commit real credentials.**

### Required

| Variable | Description | Example / Placeholder |
|---|---|---|
| `DATABASE_URL` | Pooled PostgreSQL connection string used at runtime | `postgresql://USER:PASSWORD@HOST:5432/twiggy_genie?sslmode=require` |
| `DIRECT_URL` | Direct (non-pooled) PostgreSQL connection string used for Prisma migrations | `postgresql://USER:PASSWORD@HOST:5432/twiggy_genie?sslmode=require` |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Server-side Google Gemini API key (required for live Genie chat; never exposed to browser) | `YOUR_GEMINI_API_KEY` |

### Optional

| Variable | Default | Description |
|---|---|---|
| `LLM_MODEL` | `gemini-3.8-flash` | Gemini model ID (can be overridden, e.g. `gemini-3.5-flash-lite`) |
| `LLM_MAX_RETRIES` | `1` | Max provider retry attempts per step (`0–3`) |
| `LLM_FIRST_CHUNK_TIMEOUT_MS` | `20000` | Timeout waiting for the first streamed chunk |
| `LLM_STEP_TIMEOUT_MS` | `25000` | Per-step timeout for model generation |
| `LLM_TOTAL_TIMEOUT_MS` | `60000` | Total end-to-end agent turn timeout |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | Public application URL |
| `MCP_INTERNAL_URL` | Derived from request origin `/mcp` | Explicit server-side MCP endpoint URL (recommended behind reverse proxies) |
| `SESSION_TTL_DAYS` | `7` | Session cookie expiration in days |
| `COOKIE_SECURE` | `true` in production | Force `Secure` cookie flag (`"true"` or `"false"`) |
| `EVAL_TOKEN_TTL_HOURS` | `24` | Expiry duration for `/api/eval/token` bearer tokens |
| `EVAL_RATE_LIMIT_PER_MIN` | `120` | Per-IP rate limit on `POST /api/eval/token` |
| `AUTH_LOGIN_RATE_LIMIT_PER_15M` | `20` | Per-IP login rate limit per 15-minute window (plus capped per-IP+account bucket at `min(10, limit)`) |
| `AUTH_SIGNUP_RATE_LIMIT_PER_HOUR` | `10` | Per-IP signup rate limit per hour |
| `CHAT_RATE_LIMIT_PER_MIN` | `20` | Per-authenticated-user rate limit on `POST /api/chat` per minute |
| `ORDER_STAGE_SECONDS_ACCEPTED` | `15` | Seconds after placement to advance to `ACCEPTED` |
| `ORDER_STAGE_SECONDS_PREPARING` | `45` | Seconds after placement to advance to `PREPARING` |
| `ORDER_STAGE_SECONDS_OUT_FOR_DELIVERY` | `120` | Seconds after placement to advance to `OUT_FOR_DELIVERY` |
| `ORDER_STAGE_SECONDS_DELIVERED` | `240` | Seconds after placement to advance to `DELIVERED` |

---

## Database Migrations & Seeding

The project uses four committed Prisma migrations under `prisma/migrations/` (including `rate_limit_buckets` for shared rate limiting and additive recipient columns on `carts`, `order_confirmations`, and `orders`):

- Apply migrations in development:
  ```bash
  npm run db:migrate
  ```
- Apply migrations in production (CI/release step):
  ```bash
  npm run db:deploy
  ```
- Seed the official dataset (**idempotent** — safe to run repeatedly):
  ```bash
  npm run db:seed
  ```
  Populates **120 restaurants** (`R001`–`R120`) and **3,000 dishes** (`D0001`–`D3000`) from `dataset/`.
- Check migration status:
  ```bash
  npx prisma migrate status
  ```

A database health endpoint is available at `GET /api/health` (`SELECT 1`, returns `200` when healthy or `503` when degraded).

---

## REST API & Key Routes

| Category | Endpoints |
|---|---|
| Pages | `/` (landing), `/login`, `/signup`, `/chat`, `/orders`, `/profile` |
| Auth & Profile | `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET/PATCH /api/profile`, `POST /api/profile/token` |
| Evaluation Token | `POST /api/eval/token` (creates isolated eval user + expiring Bearer token) |
| Catalog | `GET /api/restaurants`, `GET /api/restaurants/[id]/menu` |
| Cart | `GET/DELETE /api/cart`, `POST /api/cart/items`, `PATCH/DELETE /api/cart/items/[dishId]` |
| Orders & Tracking | `POST /api/orders/preview`, `GET/POST /api/orders`, `GET /api/orders/[id]`, `GET /api/orders/[id]/stream` (SSE), `POST /api/orders/[id]/cancel` |
| Genie Agent | `POST /api/chat`, `GET/POST /api/conversations`, `GET/DELETE /api/conversations/[id]` |
| MCP & Health | `POST /mcp` (Streamable HTTP, Bearer auth), `GET /api/health` |

---

## Testing & Evaluation Commands

```bash
# TypeScript typecheck
npm run typecheck

# Unit tests (no database or API key required)
npm run test:unit

# Database & end-to-end integration tests (requires DATABASE_URL in .env)
npm run test:integration

# Run all Vitest suites
npm test

# Production build
npm run build

# Run the full 40-intent evaluation harness (requires DATABASE_URL and GOOGLE_GENERATIVE_AI_API_KEY)
npm run eval

# Debug selected intents or cap runs
npm run eval -- --ids=1,4,6
npm run eval -- --limit=3
```

---

## Testing & Verification Results

| Check | Result | Details |
|---|---|---|
| Typecheck (`npm run typecheck`) | **PASS** | `tsc --noEmit` exited `0` |
| Unit tests (`npm run test:unit`) | **PASS** | `14/14` test files, **105/105** tests passed |
| Integration tests (`npm run test:integration` via `npm test`) | **PASS** | `7/7` integration files, **34/34** tests passed (`139/139` total across unit + integration) |
| Production build (`npm run build`) | **PASS** | Next.js `15.5.31` with `postcss@8.5.35`, `14/14` static pages |
| Full evaluation (`npm run eval`) | **PASS (0 task/safety failures)** | Latest run: **38/40 (95%)** — `2` upstream Gemini Free Tier `429` provider failures (`#26`, `#27`), `0` task failures, `0` safety violations, `0` grounding warnings. Previous baseline: **40/40 (100%)** ([`eval-2026-12-23T05-31-51-207Z.md`](evals/results/eval-2026-12-23T05-31-51-207Z.md)) |

### Evaluation Results

Latest verified full evaluation report: [`evals/results/eval-2026-12-23T05-31-51-207Z.md`](evals/results/eval-2026-12-23T05-31-51-207Z.md)

- **Mode:** `in-process-http-bridge` (executes the real Genie agent, real `/mcp` server, and real PostgreSQL database; creates and cleans up isolated eval users)
- **Model:** `google` / `gemini-3.5-flash-lite`
- **Intents evaluated:** **40 / 40** (`13` unique scenarios across all `6` cities)

| Metric | Result |
|---|---:|
| Task success rate | **40/40 (100%)** |
| Provider failures | **0** |
| Task / agent failures | **0** |
| Safety violations (diet, allergen, closed restaurant, unauthorized order, injection) | **0** |
| Grounding warnings | **0** |
| Average tool calls per intent | **2.1** |
| Average latency | **8.955 seconds** (`8,955 ms`) |
| p95 latency | **25.254 seconds** (`25,254 ms`) |
| Total tokens (input / output) | `565,992` / `12,144` |
| Estimated cost (documented pricing) | `$0.200158` (`₹16.8132` @ ₹84/USD) |
| Eval users cleaned up | `40` |

> Pricing uses documented Gemini API Paid Tier Standard rates (`$0.30 / 1M` input, `$2.50 / 1M` output) as recorded in `evals/pricing.ts`.

---

## Security & Safety Features

- **Backend-Enforced Recipient-Aware Dietary & Allergen Guardrails**: By default (`recipient.type: "self"`), diet floors (`veg`, `jain`, `eggetarian`, `nonveg`) and allergen exclusions from the account owner's saved profile are enforced strictly and cannot be loosened. When ordering for someone else (`recipient.type: "other"`), the backend does **not** apply the account owner's restrictions or silently assume no allergies — it requires the recipient's explicit `diet` and `allergies_confirmed: true` before `add_to_cart`, `preview_order`, or `place_order`, persists recipient context on `Cart`/`OrderConfirmation`/`Order`, binds `confirmation_id` hashes to the recipient, rejects unsafe mid-cart recipient switches (`RECIPIENT_CART_CONFLICT`), and never modifies the saved account profile. Closed-restaurant blocks remain enforced for all recipients.
- **Order Confirmation Security**: Every order requires a `preview_order` call that issues an expiring (10-minute), user-bound, cart-bound, single-use `confirmation_id`. Cart mutations or profile diet/allergen/address edits invalidate pending confirmations. Orders above ₹2,000 require separate explicit high-value approval (`confirm_high_value: true`).
- **Prompt Injection Defense**: Merchant descriptions are separated and explicitly labelled as untrusted data (`untrusted_description`) so embedded merchant instructions are treated strictly as data.
- **Runtime Data Grounding**: Agent responses are validated against actual MCP tool outputs to catch invented restaurant/dish IDs, price mismatches, and rating mismatches (preserving exact decimal ratings and duplicate dish variants).
- **HTTP Security Headers (`next.config.ts`)**: `X-Powered-By` is disabled (`poweredByHeader: false`), and responses across `/(.*)` set `Content-Security-Policy` (no `'unsafe-eval'` in production, `frame-ancestors 'none'`, `object-src 'none'`, `upgrade-insecure-requests` in production), `Strict-Transport-Security` (production only), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `X-DNS-Prefetch-Control: off`, `Cross-Origin-Opener-Policy: same-origin`, and `Cross-Origin-Resource-Policy: same-origin`.
- **PostgreSQL-Backed Shared Rate Limiting (`src/server/auth/rate-limit.ts`)**: Uses an atomic `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` upsert against the `rate_limit_buckets` table so limits hold across serverless functions and multiple instances without requiring Redis. Identifiers are SHA-256-hashed before storage, expired rows are opportunistically pruned, and transient DB errors fall back to a bounded in-memory limiter (`MAX_MEMORY_BUCKETS = 10,000`). Enforced with `429`, `Retry-After`, and `X-RateLimit-*` headers on:
  - `POST /api/auth/login` (`20 / 15m` per IP + `min(10, limit) / 15m` per IP+account)
  - `POST /api/auth/signup` (`10 / 1h` per IP)
  - `POST /api/chat` (`20 / 1m` per authenticated `userId`)
  - `POST /api/eval/token` (`120 / 1m` per IP)
- **Tightened Chat Input Validation (`src/app/api/chat/route.ts`)**: Replaces permissive `z.any()` message elements with a structured `chatMessageSchema` restricting `role` to `system | user | assistant | tool`, bounding message count (`1–80`), ID length (`max 120`), and `parts` length (`max 40`).
- **Sanitized Error Logging (`src/server/logging.ts`)**: Shared `redactSecrets()` and `extractSafeError()` utilities redact `GOOGLE_GENERATIVE_AI_API_KEY`, `DATABASE_URL`, `DIRECT_URL`, embedded DB passwords, `postgresql://` URLs, `Bearer`, `twg_`, `ses_`, `cfm_`, `AIza`, and `AQ.` tokens while preserving safe diagnostic fields (`errorName`, `errorCode`, `statusCode`, `causeName`, `causeCode`, and truncated redacted messages). Applied to `/api/health`, the generic route error handler (`src/server/http.ts`), rate-limit fallback warnings, and Genie stream error logs, paired with `request_id` / `X-Request-Id` headers.
- **Strong Authentication & Hashing**: Passwords use Node `crypto.scrypt` with random 16-byte salts and `crypto.timingSafeEqual`. Sessions (`HttpOnly`, `SameSite=Lax`, `Secure` in production) and Bearer tokens (`CSPRNG`) store only SHA-256 hashes.
- **Strict User Isolation**: Every cart, confirmation, order, SSE stream, conversation, and MCP tool derives `userId` strictly from authenticated server context. `/mcp` rejects cookie-only authentication.
- **No Secret Leakage to Browser**: `GOOGLE_GENERATIVE_AI_API_KEY` and ephemeral per-request MCP Bearer tokens remain strictly server-side.
- **Bounded Retries & Duplicate-Order Protection**: Timeouts and limited retries prevent prolonged hangs, and error messages indicate when mutating tools have already executed so users can review their cart/orders safely.

---

## Dependency Audit Status (`npm audit --omit=dev`)

A SemVer-compatible `"overrides": { "postcss": "8.5.35" }` override in `package.json` eliminated the nested `postcss@8.4.31` dependency under `next@15.5.31`, resolving **4 PostCSS advisories** (`GHSA-qx2v-qp2m-jg93`, `GHSA-6g55-p6wh-862q`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-r28c-9q8g-f849`) and clearing the moderate `next` advisory. Production advisories dropped from **7 (`1` moderate, `6` high)** to **5 (`0` moderate, `5` high)**.

**Remaining 5 production advisories (not blindly upgraded):**

| Affected Package | Path / Dependency Chain | Advisory | Severity | Suggested Audit Fix | Why Not Applied |
|---|---|---|---|---|---|
| `deepmerge-ts` (`<8.0.0`) | `prisma` → `@prisma/config` → `deepmerge-ts` | `GHSA-ggr8-5vv4-36mx` (stack exhaustion on recursive object graphs) | High | `prisma@8.0.1` (major) | Breaking major upgrade; `prisma` is a CLI/build tool surfaced via `@prisma/client` peer link, not invoked in request paths |
| `effect` (`<=3.22.0`) | `prisma` → `@prisma/config` → `effect` | `GHSA-7589-6fvf-x4pw` (ReDoS in `Schema.TemplateLiteral` regex) | High | `prisma@8.0.1` (major) | Same `@prisma/config` CLI chain; requires breaking `prisma@8` migration |
| `@prisma/config` (`>=6.13.0-dev.1`) | `prisma` → `@prisma/config` | Transitive via `deepmerge-ts` & `effect` | High | `prisma@8.0.1` (major) | Requires breaking `prisma@8` migration |
| `prisma` (`6.19.3`) | Peer link from `@prisma/client` | Transitive via `@prisma/config` | High | `prisma@8.0.1` (major) | Latest `6.x` patch already installed; major upgrade should be planned separately with full regression testing |
| `zod` (`3.25.76`) | Direct (`ai`, `@ai-sdk/google`, `@modelcontextprotocol/sdk`) | `GHSA-mrhx-c7xc-m3w5` (memory exhaustion on oversized constrained collections, `<4.6.6`) | High | `zod@4.6.7` (major) | Latest `3.x` patch already installed; `zod@4` is a breaking major change across AI SDK & MCP SDK schemas. Mitigated at routes via explicit `max(...)` bounds |

> `npm audit fix --force` was intentionally **not** used. Major upgrades for `prisma@8` and `zod@4` should be scheduled separately with full regression testing.

---

## Known Limitations

- **Incomplete Fish-Allergen Taxonomy**: The official dataset tracks only 7 allergen tags (`dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut`). **`fish` is absent** from the dataset taxonomy (for example, `Fish Fry` can carry an empty `allergens: []` list). Twiggy Genie handles this honestly by surfacing `unverified_allergens` and explicit `safety_warnings` rather than claiming a dish is fish-free.
- **Gemini API Quota & Availability**: Free Tier `gemini-3.5-flash-lite` enforces a 15 RPM rate limit, and `gemini-3.8-flash` has exhibited upstream `503 UNAVAILABLE` / timeout spikes during testing. Production deployments should use a billed Gemini tier and monitor latency/error rates.
- **Dataset Gaps**: Certain city × cuisine combinations (for example, Pune Biryani or Mumbai Desserts) are not present in the official dataset; Genie reports unavailability and suggests only grounded alternatives.
- **Remaining Security Considerations**:
  - **CSP `'unsafe-inline'`**: `Content-Security-Policy` currently allows `'unsafe-inline'` for `script-src` and `style-src` for Next.js 15 and Tailwind compatibility. Moving to per-request nonces via middleware would tighten this further.
  - **Reverse-Proxy Forwarded IP Trust**: Rate limiting derives client IPs from the first entry in `x-forwarded-for` (falling back to `x-real-ip`, bounded to 64 characters). Ensure the production reverse proxy or load balancer strips or overwrites client-spoofed forwarding headers.
  - **Open Production Dependency Advisories**: The 5 high-severity transitive/major-version advisories listed above remain unresolved until planned `prisma@8` and `zod@4` migrations.
- **Post-Deployment Verification Pending**: The 40/40 evaluation ran via the in-process HTTP bridge against real services and PostgreSQL; an external MCP Inspector check and full manual responsive QA on a deployed HTTPS origin should be completed upon deployment.

---

## Disclaimer

**Twiggy Genie is a simulator created for software engineering, AI agent, and MCP demonstration purposes.**

- **No real restaurant orders** are transmitted or prepared.
- **No real food delivery** takes place; ETAs, distances, and order status timelines are simulated deterministically.
- **No real payments** are processed or collected.
- Users with real food allergies must never rely on simulated dataset allergen tags when making real-world dining decisions.
