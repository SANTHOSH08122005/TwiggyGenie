import { createGoogleGenerativeAI } from "@ai-sdk/google";
import type { LanguageModel } from "ai";
import { DomainError } from "@/server/domain/errors";

export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

export interface ResolvedLanguageModel {
  model: LanguageModel;
  provider: "google";
  modelId: string;
}

/**
 * Modular LLM provider configuration for the Genie AI agent.
 * Changing models only requires updating `LLM_MODEL` (or swapping the
 * provider branch here) without rewriting the agent or MCP bridge.
 *
 * Strictly server-side: never expose GOOGLE_GENERATIVE_AI_API_KEY to browser code.
 */
export function resolveGenieLanguageModel(): ResolvedLanguageModel {
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  if (!apiKey) {
    throw new DomainError(
      "LLM_NOT_CONFIGURED",
      "Genie AI is not configured yet. Add GOOGLE_GENERATIVE_AI_API_KEY to the server environment to enable live chat.",
      503
    );
  }

  const modelId = process.env.LLM_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const googleProvider = createGoogleGenerativeAI({ apiKey });

  return {
    model: googleProvider(modelId),
    provider: "google",
    modelId,
  };
}
