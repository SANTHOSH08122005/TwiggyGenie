import type { User } from "@prisma/client";
import {
  stepCountIs,
  streamText,
  type LanguageModel,
  type ModelMessage,
} from "ai";
import { DomainError } from "@/server/domain/errors";
import { redactSecrets } from "@/server/logging";
import { viewCart } from "@/server/services/cart.service";
import {
  createGroundingIndex,
  validateResponseGrounding,
  type GroundingIssue,
} from "@/server/agent/grounding";
import {
  connectMcpToolBridge,
  type McpToolExecutionLog,
} from "@/server/agent/mcp-bridge";
import { buildGenieSystemPrompt } from "@/server/agent/prompt";
import { resolveGenieLanguageModel } from "@/server/agent/provider";

export const GENIE_MAX_STEPS = 10;

export interface GenieRetryAndTimeoutConfig {
  maxRetries: number;
  firstChunkMs: number;
  stepMs: number;
  totalMs: number;
}

export const DEFAULT_GENIE_RESILIENCE: GenieRetryAndTimeoutConfig = {
  maxRetries: 1,
  firstChunkMs: 20_000,
  stepMs: 25_000,
  totalMs: 60_000,
};

function parseBoundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function getGenieResilienceConfig(): GenieRetryAndTimeoutConfig {
  return {
    maxRetries: parseBoundedInt(
      process.env.LLM_MAX_RETRIES,
      DEFAULT_GENIE_RESILIENCE.maxRetries,
      0,
      3
    ),
    firstChunkMs: parseBoundedInt(
      process.env.LLM_FIRST_CHUNK_TIMEOUT_MS,
      DEFAULT_GENIE_RESILIENCE.firstChunkMs,
      1_000,
      60_000
    ),
    stepMs: parseBoundedInt(
      process.env.LLM_STEP_TIMEOUT_MS,
      DEFAULT_GENIE_RESILIENCE.stepMs,
      1_000,
      120_000
    ),
    totalMs: parseBoundedInt(
      process.env.LLM_TOTAL_TIMEOUT_MS,
      DEFAULT_GENIE_RESILIENCE.totalMs,
      1_000,
      180_000
    ),
  };
}

export function formatUserFacingAgentError(
  err: unknown,
  requestId: string,
  options?: { mutatingToolsCompleted?: boolean }
): string {
  if (err instanceof DomainError) return err.message;

  const info = extractSafeProviderError(err);
  const status = typeof info.statusCode === "number" ? info.statusCode : undefined;
  const errorName = String(info.errorName ?? "");
  const causeName = String(info.causeName ?? "");
  const ref = requestId.slice(0, 8);
  const recoveryHint = options?.mutatingToolsCompleted
    ? " Earlier cart or preview updates may already be saved — please check your cart before retrying to avoid duplicate items."
    : "";

  if (status === 503 || status === 429) {
    return `The AI model is temporarily overloaded. Please wait a moment and try again.${recoveryHint} (ref: ${ref})`;
  }
  if (
    errorName === "TimeoutError" ||
    errorName === "AbortError" ||
    causeName === "TimeoutError" ||
    causeName === "AbortError" ||
    String(info.errorMessage ?? "").toLowerCase().includes("timed out")
  ) {
    return `The AI model took too long to respond and timed out. Please try again.${recoveryHint} (ref: ${ref})`;
  }
  if (status === 401 || status === 403) {
    return `The AI service rejected the server configuration. Please try again later. (ref: ${ref})`;
  }
  return `Genie ran into a temporary issue connecting to the AI model. Please try again.${recoveryHint} (ref: ${ref})`;
}

const MUTATING_MCP_TOOLS = new Set([
  "add_to_cart",
  "preview_order",
  "place_order",
  "cancel_order",
]);

export function extractSafeProviderError(err: unknown): Record<string, unknown> {
  if (!err || typeof err !== "object") {
    return { errorMessage: redactSecrets(String(err)) };
  }
  const e = err as Record<string, unknown>;
  const lastErr =
    e.lastError && typeof e.lastError === "object"
      ? (e.lastError as Record<string, unknown>)
      : null;
  const cause = lastErr ?? (e.cause && typeof e.cause === "object" ? (e.cause as Record<string, unknown>) : null);

  const info: Record<string, unknown> = {
    errorName: typeof e.name === "string" ? e.name : "UnknownError",
    errorMessage:
      typeof e.message === "string" ? redactSecrets(e.message) : undefined,
    statusCode:
      typeof e.statusCode === "number"
        ? e.statusCode
        : typeof cause?.statusCode === "number"
          ? cause.statusCode
          : undefined,
    responseBody:
      typeof e.responseBody === "string"
        ? redactSecrets(e.responseBody)
        : typeof cause?.responseBody === "string"
          ? redactSecrets(cause.responseBody)
          : undefined,
    isRetryable:
      typeof e.isRetryable === "boolean"
        ? e.isRetryable
        : typeof cause?.isRetryable === "boolean"
          ? cause.isRetryable
          : undefined,
    causeName: typeof cause?.name === "string" ? cause.name : undefined,
    causeMessage:
      typeof cause?.message === "string"
        ? redactSecrets(cause.message)
        : undefined,
  };
  return Object.fromEntries(
    Object.entries(info).filter(([, v]) => v !== undefined)
  );
}

export type ProviderErrorCategory =
  | "provider_overloaded_503"
  | "provider_rate_limit_429"
  | "provider_timeout"
  | "provider_auth_error"
  | "provider_stream_error";

export interface SanitizedProviderError {
  category: ProviderErrorCategory;
  errorName: string;
  statusCode?: number;
  isRetryable?: boolean;
  message: string;
}

export function categorizeProviderError(err: unknown): SanitizedProviderError {
  const info = extractSafeProviderError(err);
  const statusCode =
    typeof info.statusCode === "number" ? info.statusCode : undefined;
  const errorName =
    typeof info.errorName === "string" ? info.errorName : "UnknownError";
  const causeName = typeof info.causeName === "string" ? info.causeName : "";
  const rawMsg =
    (typeof info.causeMessage === "string" && info.causeMessage) ||
    (typeof info.errorMessage === "string" && info.errorMessage) ||
    "Provider error";

  let category: ProviderErrorCategory = "provider_stream_error";
  if (statusCode === 503) {
    category = "provider_overloaded_503";
  } else if (statusCode === 429) {
    category = "provider_rate_limit_429";
  } else if (
    errorName === "TimeoutError" ||
    errorName === "AbortError" ||
    causeName === "TimeoutError" ||
    causeName === "AbortError" ||
    rawMsg.toLowerCase().includes("timed out")
  ) {
    category = "provider_timeout";
  } else if (statusCode === 401 || statusCode === 403) {
    category = "provider_auth_error";
  }

  return {
    category,
    errorName,
    ...(statusCode !== undefined ? { statusCode } : {}),
    ...(typeof info.isRetryable === "boolean"
      ? { isRetryable: info.isRetryable }
      : {}),
    message: rawMsg,
  };
}

export interface RunGenieAgentParams {
  user: User;
  bearerToken: string;
  mcpUrl: string;
  messages: ModelMessage[];
  requestId?: string;
  conversationId?: string;
  modelOverride?: LanguageModel;
  resilienceOverride?: Partial<GenieRetryAndTimeoutConfig>;
  customFetch?: typeof fetch;
  onComplete?: (info: {
    text: string;
    toolLogs: McpToolExecutionLog[];
    groundingWarnings: GroundingIssue[];
    providerError: SanitizedProviderError | null;
    modelId: string;
    inputTokens: number | undefined;
    outputTokens: number | undefined;
  }) => Promise<void> | void;
  onCleanup?: () => Promise<void> | void;
}

export async function runGenieAgentStream(params: RunGenieAgentParams) {
  const {
    user,
    bearerToken,
    mcpUrl,
    messages,
    requestId,
    conversationId,
    modelOverride,
    resilienceOverride,
    customFetch,
    onComplete,
    onCleanup,
  } = params;

  const baseResilience = getGenieResilienceConfig();
  const resilience: GenieRetryAndTimeoutConfig = {
    ...baseResilience,
    ...resilienceOverride,
  };

  const startedAt = Date.now();
  const resolved = modelOverride
    ? { model: modelOverride, provider: "google" as const, modelId: "override" }
    : resolveGenieLanguageModel();

  const cart = await viewCart(user);
  const bridge = await connectMcpToolBridge({
    mcpUrl,
    bearerToken,
    initialGroundingIndex: createGroundingIndex(cart),
    customFetch,
  });

  let cleanedUp = false;
  let errorLogged = false;
  let capturedProviderError: SanitizedProviderError | null = null;
  const cleanupOnce = async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    await bridge.close();
    if (onCleanup) await onCleanup();
  };

  try {
    const system = buildGenieSystemPrompt({ user, cart });

    // `maxRetries` applies strictly to LLM HTTP requests before tool execution
    // starts — never to already-executed MCP tool calls. Ordering idempotency is
    // additionally guaranteed by single-use confirmation_id claims in PostgreSQL.
    const stream = streamText({
      model: resolved.model,
      system,
      messages,
      tools: bridge.tools,
      maxRetries: resilience.maxRetries,
      timeout: {
        firstChunkMs: resilience.firstChunkMs,
        stepMs: resilience.stepMs,
        totalMs: resilience.totalMs,
      },
      stopWhen: stepCountIs(GENIE_MAX_STEPS),
      onFinish: async (event) => {
        try {
          const groundingWarnings = validateResponseGrounding(
            event.text,
            bridge.groundingIndex
          );
          if (groundingWarnings.length > 0) {
            console.warn("[genie:grounding_warning]", {
              requestId: requestId ?? null,
              conversationId: conversationId ?? null,
              modelId: resolved.modelId,
              issues: groundingWarnings,
            });
          }
          if (onComplete) {
            await onComplete({
              text: event.text,
              toolLogs: bridge.logs,
              groundingWarnings,
              providerError: capturedProviderError,
              modelId: resolved.modelId,
              inputTokens: event.totalUsage?.inputTokens,
              outputTokens: event.totalUsage?.outputTokens,
            });
          }
        } finally {
          await cleanupOnce();
        }
      },
      onAbort: async () => {
        await cleanupOnce();
      },
      onError: async ({ error }) => {
        if (!capturedProviderError) {
          capturedProviderError = categorizeProviderError(error);
        }
        if (!errorLogged) {
          errorLogged = true;
          console.error("[genie:stream_error]", {
            requestId: requestId ?? null,
            conversationId: conversationId ?? null,
            provider: resolved.provider,
            modelId: resolved.modelId,
            durationMs: Date.now() - startedAt,
            toolCallsCompleted: bridge.logs.length,
            category: capturedProviderError.category,
            ...extractSafeProviderError(error),
          });
        }
        await cleanupOnce();
      },
    });

    return {
      stream,
      modelId: resolved.modelId,
      toolNames: bridge.toolNames,
      getToolLogs: () => bridge.logs,
      getProviderError: () => capturedProviderError,
      hasMutatingToolCall: () =>
        bridge.logs.some(
          (l) => MUTATING_MCP_TOOLS.has(l.toolName) && !l.isError
        ),
      cleanup: cleanupOnce,
    };
  } catch (err) {
    await cleanupOnce();
    throw err;
  }
}
