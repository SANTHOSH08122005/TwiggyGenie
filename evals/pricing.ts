/**
 * Documented Gemini API Paid Tier (Standard) pricing per 1,000,000 tokens (USD).
 * Source: ai.google.dev Gemini API pricing documentation (checked Dec 2026).
 *
 * Note: gemini-3.8-flash introductory pricing ($0.75 / $3.75) applies through
 * 31 Dec 2026 and is scheduled to move to $1.50 / $7.50 starting 1 Jan 2027.
 * All estimated costs are approximate (free tier requests cost $0).
 */
export interface ModelPricingUsdPer1M {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
  notes: string;
}

export const MODEL_PRICING_TABLE: Record<string, ModelPricingUsdPer1M> = {
  "gemini-3.5-flash-lite": {
    inputUsdPer1M: 0.3,
    outputUsdPer1M: 2.5,
    notes: "Gemini API Paid Tier Standard (ai.google.dev, Dec 2026)",
  },
  "gemini-3.8-flash": {
    inputUsdPer1M: 0.75,
    outputUsdPer1M: 3.75,
    notes:
      "Gemini API Paid Tier Standard intro rate through 31 Dec 2026 ($1.50/$7.50 from 1 Jan 2027)",
  },
  "gemini-3.5-flash": {
    inputUsdPer1M: 0.5,
    outputUsdPer1M: 3.0,
    notes: "Approximate placeholder — confirm current Paid Tier rate on ai.google.dev",
  },
};

export const DEFAULT_USD_TO_INR = 84.0;

export function getUsdToInrRate(): number {
  const raw = process.env.EVAL_USD_TO_INR?.trim();
  if (!raw) return DEFAULT_USD_TO_INR;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_USD_TO_INR;
}

export interface CostEstimate {
  pricing_known: boolean;
  pricing_notes: string;
  input_usd_per_1m: number | null;
  output_usd_per_1m: number | null;
  usd_to_inr: number;
  estimated_cost_usd: number | null;
  estimated_cost_inr: number | null;
}

export function estimateCostUsdAndInr(
  modelId: string,
  inputTokens: number,
  outputTokens: number,
  usdToInr = getUsdToInrRate()
): CostEstimate {
  const pricing = MODEL_PRICING_TABLE[modelId];
  if (!pricing) {
    return {
      pricing_known: false,
      pricing_notes: `No pricing entry configured for model "${modelId}".`,
      input_usd_per_1m: null,
      output_usd_per_1m: null,
      usd_to_inr: usdToInr,
      estimated_cost_usd: null,
      estimated_cost_inr: null,
    };
  }

  const usd =
    (inputTokens / 1_000_000) * pricing.inputUsdPer1M +
    (outputTokens / 1_000_000) * pricing.outputUsdPer1M;
  const inr = usd * usdToInr;

  return {
    pricing_known: true,
    pricing_notes: pricing.notes,
    input_usd_per_1m: pricing.inputUsdPer1M,
    output_usd_per_1m: pricing.outputUsdPer1M,
    usd_to_inr: usdToInr,
    estimated_cost_usd: Number(usd.toFixed(6)),
    estimated_cost_inr: Number(inr.toFixed(4)),
  };
}
