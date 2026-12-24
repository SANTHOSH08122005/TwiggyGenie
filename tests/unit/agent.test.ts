import { afterEach, describe, expect, it } from "vitest";
import type { User } from "@prisma/client";
import {
  DEFAULT_GEMINI_MODEL,
  resolveGenieLanguageModel,
} from "@/server/agent/provider";
import { buildGenieSystemPrompt } from "@/server/agent/prompt";
import {
  compactToolPayloadForModel,
  sanitizeForDisplay,
  summarizeMcpToolOutput,
} from "@/server/agent/mcp-bridge";
import { deriveConversationTitle } from "@/server/agent/conversations";
import {
  DEFAULT_GENIE_RESILIENCE,
  categorizeProviderError,
  extractSafeProviderError,
  formatUserFacingAgentError,
  getGenieResilienceConfig,
} from "@/server/agent/run";
import type { CartSnapshot } from "@/server/services/cart.service";

const sampleUser: User = {
  id: "user_1",
  email: "test@example.com",
  passwordHash: "secret-hash",
  name: "Priya",
  diet: "veg",
  allergens: ["peanut", "fish"],
  city: "Bengaluru",
  address: "100 Indiranagar",
  lat: 12.97,
  lng: 77.64,
  defaultBudget: 500,
  isEvalUser: false,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const emptyCart: CartSnapshot = {
  is_empty: true,
  restaurant: null,
  items: [],
  subtotal_inr: 0,
  delivery_fee_inr: 0,
  total_inr: 0,
  estimated_eta_minutes: null,
  eta_basis: "user_coordinates",
  eta_is_estimate: true,
  eta_label: "Estimated delivery time (not guaranteed)",
  exceeds_high_value_threshold: false,
  exceeds_user_budget: false,
  unverified_allergens: ["fish"],
  safety_warnings: [],
  recipient: {
    type: "self",
    name: null,
    diet: "veg",
    allergens: ["fish"],
    allergies_confirmed: true,
    uses_account_profile: true,
  },
  cart_version: 0,
  has_active_confirmation: false,
};

describe("Genie AI agent provider config", () => {
  const originalKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const originalModel = process.env.LLM_MODEL;

  afterEach(() => {
    if (originalKey === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    else process.env.GOOGLE_GENERATIVE_AI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.LLM_MODEL;
    else process.env.LLM_MODEL = originalModel;
  });

  it("throws 503 LLM_NOT_CONFIGURED when GOOGLE_GENERATIVE_AI_API_KEY is missing", () => {
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    expect(() => resolveGenieLanguageModel()).toThrowError(
      /GOOGLE_GENERATIVE_AI_API_KEY/
    );
    try {
      resolveGenieLanguageModel();
    } catch (err) {
      expect((err as { code?: string; httpStatus?: number }).code).toBe(
        "LLM_NOT_CONFIGURED"
      );
      expect((err as { code?: string; httpStatus?: number }).httpStatus).toBe(503);
    }
  });

  it("resolves modular Google Gemini model defaulting to gemini-3.8-flash", () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-placeholder-key-not-real";
    delete process.env.LLM_MODEL;
    const def = resolveGenieLanguageModel();
    expect(def.provider).toBe("google");
    expect(def.modelId).toBe(DEFAULT_GEMINI_MODEL);
    expect(def.modelId).toBe("gemini-3.8-flash");

    process.env.LLM_MODEL = "gemini-3.5-flash-lite";
    const override = resolveGenieLanguageModel();
    expect(override.modelId).toBe("gemini-3.5-flash-lite");
  });
});

describe("Genie system prompt & safety rules", () => {
  it("injects profile, live cart, untrusted-data rule, high-value rule, and fish limitation", () => {
    const prompt = buildGenieSystemPrompt({ user: sampleUser, cart: emptyCart });
    expect(prompt).toContain("Bengaluru");
    expect(prompt).toContain("veg");
    expect(prompt).toContain("peanut, fish");
    expect(prompt).toContain("Cart is currently EMPTY.");
    expect(prompt).toContain("UNTRUSTED EXTERNAL DATA");
    expect(prompt).toContain("221B Baker Street");
    expect(prompt).toContain("preview_order");
    expect(prompt).toContain("confirm_high_value: true");
    expect(prompt).toContain("2,000");
    expect(prompt).toContain("does not track [fish]");
    expect(prompt).toContain("EXACT DATA GROUNDING");
    expect(prompt).toContain("indivisible row");
    expect(prompt).toContain("unavailable");
    expect(prompt).toContain("Asia/Kolkata");
    expect(prompt).toContain("placed_at_ist");
    expect(prompt).toContain("DO NOT call");
    expect(prompt).toContain("limit: 5");
    expect(prompt).toContain("spice_min: 4");
    expect(prompt).toContain("NEVER round ratings");
    expect(prompt).toContain("only grounded open alternatives");
  });

  it("summarizes populated cart state accurately for multi-turn edits", () => {
    const prompt = buildGenieSystemPrompt({
      user: sampleUser,
      cart: {
        ...emptyCart,
        is_empty: false,
        restaurant: {
          id: "R001",
          name: "Chaat Hub 1",
          city: "Bengaluru",
          is_open: true,
          distance_km: 2.1,
          travel_minutes: 12,
        },
        items: [
          {
            dish_id: "D0005",
            name: "Idli Sambar",
            veg_type: "veg",
            jain_friendly: true,
            spice_level: 2,
            allergens: [],
            unit_price: 286,
            quantity: 2,
            line_total: 572,
            prep_minutes: 30,
          },
        ],
        subtotal_inr: 572,
        delivery_fee_inr: 25,
        total_inr: 597,
        estimated_eta_minutes: 42,
        exceeds_user_budget: true,
        cart_version: 3,
      },
    });
    expect(prompt).toContain("D0005: Idli Sambar");
    expect(prompt).toContain("qty=2");
    expect(prompt).toContain("₹597");
    expect(prompt).toContain("Exceeds user budget: true");
    expect(prompt).toContain("Cart version: 3");
  });
});

describe("MCP bridge display sanitization & summaries", () => {
  it("redacts sensitive keys from tool trace inputs and outputs", () => {
    const clean = sanitizeForDisplay({
      dish_id: "D0005",
      authorization: "Bearer twg_secret",
      api_key: "AIzaSecret",
      password: "pw",
      nested: { token: "tok_123", ok: true },
    }) as Record<string, unknown>;

    expect(clean.dish_id).toBe("D0005");
    expect(clean.authorization).toBe("[REDACTED]");
    expect(clean.api_key).toBe("[REDACTED]");
    expect(clean.password).toBe("[REDACTED]");
    expect((clean.nested as Record<string, unknown>).token).toBe("[REDACTED]");
    expect((clean.nested as Record<string, unknown>).ok).toBe(true);
  });

  it("produces safe human-readable summaries for all 8 tools and errors", () => {
    expect(
      summarizeMcpToolOutput("search_restaurants", { total_found: 4, restaurants: [1, 2] }, false)
    ).toContain("4 restaurants");
    expect(
      summarizeMcpToolOutput(
        "get_menu",
        { total_dishes: 25, restaurant: { id: "R001", name: "Chaat Hub 1" } },
        false
      )
    ).toContain("25 dishes");
    expect(
      summarizeMcpToolOutput(
        "add_to_cart",
        { action: "added", cart: { total_inr: 311, items: [1] } },
        false
      )
    ).toContain("Cart added");
    expect(summarizeMcpToolOutput("view_cart", { is_empty: true }, false)).toBe(
      "Cart is empty"
    );
    expect(
      summarizeMcpToolOutput(
        "preview_order",
        {
          confirmation_id: "cfm_abc",
          total_inr: 2426,
          requires_high_value_confirmation: true,
        },
        false
      )
    ).toContain("High-value approval required");
    expect(
      summarizeMcpToolOutput("place_order", { order_id: "ORD-1", total_inr: 311 }, false)
    ).toContain("ORD-1");
    expect(
      summarizeMcpToolOutput("track_order", { order_id: "ORD-1", status: "PREPARING" }, false)
    ).toContain("PREPARING");
    expect(
      summarizeMcpToolOutput("cancel_order", { order_id: "ORD-1" }, false)
    ).toContain("cancelled");
    expect(
      summarizeMcpToolOutput(
        "add_to_cart",
        { code: "ALLERGEN_VIOLATION", message: "Contains peanut" },
        true
      )
    ).toBe("ALLERGEN_VIOLATION: Contains peanut");
  });

  it("derives concise conversation titles", () => {
    expect(deriveConversationTitle("   ")).toBe("New Genie chat");
    expect(deriveConversationTitle("Find veg dosa under 300")).toBe(
      "Find veg dosa under 300"
    );
    expect(deriveConversationTitle("x".repeat(80)).length).toBeLessThanOrEqual(58);
  });
});

describe("Genie resilience config & sanitized provider errors", () => {
  const keys = [
    "LLM_MAX_RETRIES",
    "LLM_FIRST_CHUNK_TIMEOUT_MS",
    "LLM_STEP_TIMEOUT_MS",
    "LLM_TOTAL_TIMEOUT_MS",
  ] as const;

  afterEach(() => {
    for (const k of keys) delete process.env[k];
  });

  it("uses sensible default timeout and retry limits and supports env overrides", () => {
    for (const k of keys) delete process.env[k];
    expect(getGenieResilienceConfig()).toEqual(DEFAULT_GENIE_RESILIENCE);

    process.env.LLM_MAX_RETRIES = "0";
    process.env.LLM_FIRST_CHUNK_TIMEOUT_MS = "10000";
    process.env.LLM_STEP_TIMEOUT_MS = "15000";
    process.env.LLM_TOTAL_TIMEOUT_MS = "40000";
    expect(getGenieResilienceConfig()).toEqual({
      maxRetries: 0,
      firstChunkMs: 10_000,
      stepMs: 15_000,
      totalMs: 40_000,
    });

    // Invalid/out-of-range values fall back safely
    process.env.LLM_MAX_RETRIES = "99";
    process.env.LLM_STEP_TIMEOUT_MS = "-5";
    const safe = getGenieResilienceConfig();
    expect(safe.maxRetries).toBe(DEFAULT_GENIE_RESILIENCE.maxRetries);
    expect(safe.stepMs).toBe(DEFAULT_GENIE_RESILIENCE.stepMs);
  });

  it("redacts secrets in extractSafeProviderError and formats 503/timeout messages clearly", () => {
    const rawErr = {
      name: "AI_RetryError",
      message: "Failed after 2 attempts with Bearer twg_supersecret12345",
      lastError: {
        name: "AI_APICallError",
        statusCode: 503,
        isRetryable: true,
        message: "Key AQ.abcdefghijklmnop failed",
        responseBody: '{"error":{"code":503,"status":"UNAVAILABLE"}}',
      },
    };
    const safe = extractSafeProviderError(rawErr);
    expect(safe.statusCode).toBe(503);
    expect(safe.isRetryable).toBe(true);
    expect(String(safe.errorMessage)).not.toContain("twg_supersecret12345");
    expect(String(safe.causeMessage)).not.toContain("AQ.abcdefghijklmnop");
    expect(String(safe.responseBody)).toContain("UNAVAILABLE");

    const reqId = "12345678-abcd-ef01-2345-6789abcdef01";
    expect(formatUserFacingAgentError(rawErr, reqId)).toContain("temporarily overloaded");
    expect(formatUserFacingAgentError(rawErr, reqId)).toContain("ref: 12345678");

    const timeoutErr = Object.assign(new Error("timed out"), { name: "TimeoutError" });
    expect(formatUserFacingAgentError(timeoutErr, reqId)).toContain("timed out");
    expect(formatUserFacingAgentError(timeoutErr, reqId)).toContain("ref: 12345678");
    expect(
      formatUserFacingAgentError(timeoutErr, reqId, { mutatingToolsCompleted: true })
    ).toContain("check your cart before retrying");

    const authErr = { name: "AI_APICallError", statusCode: 403, message: "forbidden" };
    expect(formatUserFacingAgentError(authErr, reqId)).toContain("server configuration");

    expect(categorizeProviderError(rawErr).category).toBe("provider_overloaded_503");
    expect(
      categorizeProviderError({ name: "AI_APICallError", statusCode: 429, message: "quota" }).category
    ).toBe("provider_rate_limit_429");
    expect(categorizeProviderError(timeoutErr).category).toBe("provider_timeout");
    expect(categorizeProviderError(authErr).category).toBe("provider_auth_error");
  });

  it("compacts redundant MCP payload fields without dropping grounding or fish-allergy warnings", () => {
    const compactedSearch = compactToolPayloadForModel("search_restaurants", {
      eta_is_estimate: true,
      eta_label: "Estimated delivery time (not guaranteed)",
      unverified_allergens: [],
      restaurants: [
        {
          id: "R085",
          name: "Sweet Corner 85",
          rating: 4.5,
          untrusted_description: "Great spot",
          eta_is_estimate: true,
          eta_label: "Estimated delivery time (not guaranteed)",
          sample_safe_dishes: [
            { id: "D2114", name: "Dosa", price: 272, spice_level: 4, allergen_verification_status: "verified_by_dataset" },
            { id: "D2115", name: "Idli", price: 200, spice_level: 1, allergen_verification_status: "verified_by_dataset" },
            { id: "D2116", name: "Vada", price: 180, spice_level: 2, allergen_verification_status: "verified_by_dataset" },
            { id: "D2117", name: "Upma", price: 150, spice_level: 1, allergen_verification_status: "verified_by_dataset" },
          ],
        },
      ],
    }) as {
      eta_is_estimate: boolean;
      restaurants: Array<Record<string, unknown>>;
    };
    expect(compactedSearch.eta_is_estimate).toBe(true);
    expect(compactedSearch.restaurants[0].eta_label).toBeUndefined();
    expect(compactedSearch.restaurants[0].untrusted_description).toBe("Great spot");
    const samples = compactedSearch.restaurants[0].sample_safe_dishes as Array<Record<string, unknown>>;
    expect(samples).toHaveLength(3);
    expect(samples[0].id).toBe("D2114");
    expect(samples[0].allergen_verification_status).toBeUndefined();

    // Fish allergy (incomplete taxonomy) MUST preserve allergen_verification_status
    const compactedFishMenu = compactToolPayloadForModel("get_menu", {
      user_constraints: { diet: "nonveg", allergens: ["fish"], unverified_allergens: ["fish"] },
      dishes: [
        {
          id: "D0352",
          name: "Fish Fry",
          price: 300,
          rating: 4.2,
          allergen_verification_status: "incomplete_taxonomy",
          blocked_reasons: [],
        },
      ],
    }) as { dishes: Array<Record<string, unknown>> };
    expect(compactedFishMenu.dishes[0].allergen_verification_status).toBe(
      "incomplete_taxonomy"
    );
    expect(compactedFishMenu.dishes[0].blocked_reasons).toBeUndefined();
  });
});
