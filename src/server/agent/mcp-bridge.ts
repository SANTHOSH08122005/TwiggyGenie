import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { jsonSchema, tool, type ToolSet } from "ai";
import {
  createGroundingIndex,
  recordToolGroundingFacts,
  type GroundingIndex,
} from "@/server/agent/grounding";

export interface McpToolExecutionLog {
  toolName: string;
  input: Record<string, unknown>;
  outputSummary: string;
  isError: boolean;
  durationMs: number;
}

const SENSITIVE_KEYS = new Set([
  "authorization",
  "token",
  "password",
  "passwordhash",
  "password_hash",
  "apikey",
  "api_key",
  "secret",
  "cookie",
]);

export function sanitizeForDisplay(value: unknown, depth = 0): unknown {
  if (depth > 4 || value == null) return value;
  if (typeof value === "string") {
    return value.length > 400 ? `${value.slice(0, 400)}…` : value;
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 12).map((item) => sanitizeForDisplay(item, depth + 1));
  }
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      result[key] = "[REDACTED]";
    } else {
      result[key] = sanitizeForDisplay(val, depth + 1);
    }
  }
  return result;
}

export function summarizeMcpToolOutput(
  toolName: string,
  payload: Record<string, unknown>,
  isError: boolean
): string {
  if (isError) {
    const code = typeof payload.code === "string" ? payload.code : "ERROR";
    const message =
      typeof payload.message === "string" ? payload.message : "Tool call failed";
    return `${code}: ${message}`;
  }

  switch (toolName) {
    case "search_restaurants": {
      const count = Array.isArray(payload.restaurants)
        ? payload.restaurants.length
        : 0;
      const total =
        typeof payload.total_found === "number" ? payload.total_found : count;
      if (total === 0 && typeof payload.note === "string") return payload.note;
      return `Found ${total} restaurant${total === 1 ? "" : "s"} (showing ${count})`;
    }
    case "get_menu": {
      const rest = payload.restaurant as { id?: string; name?: string } | undefined;
      const total =
        typeof payload.total_dishes === "number" ? payload.total_dishes : 0;
      return `Loaded ${total} dishes from ${rest?.name ?? rest?.id ?? "restaurant"}`;
    }
    case "add_to_cart": {
      const action = typeof payload.action === "string" ? payload.action : "updated";
      const cart = payload.cart as { total_inr?: number; items?: unknown[] } | undefined;
      return `Cart ${action} · ₹${cart?.total_inr ?? 0} total (${cart?.items?.length ?? 0} items)`;
    }
    case "view_cart": {
      if (payload.is_empty) return "Cart is empty";
      const items = Array.isArray(payload.items) ? payload.items.length : 0;
      return `${items} item${items === 1 ? "" : "s"} · ₹${payload.total_inr ?? 0} total`;
    }
    case "preview_order": {
      const hv = payload.requires_high_value_confirmation ? " · High-value approval required" : "";
      return `Preview ready (${payload.confirmation_id ?? ""}) · ₹${payload.total_inr ?? 0}${hv}`;
    }
    case "place_order":
      return `Order ${payload.order_id ?? ""} placed · ₹${payload.total_inr ?? 0}`;
    case "track_order":
      return `Order ${payload.order_id ?? ""} is ${payload.status ?? "unknown"}`;
    case "cancel_order":
      return `Order ${payload.order_id ?? ""} cancelled`;
    default:
      return "Completed";
  }
}

/**
 * Trims strictly redundant repeated fields from MCP tool outputs before they
 * enter the LLM context window (e.g. duplicate per-restaurant `eta_label` and
 * `eta_is_estimate` copies already present at the top level).
 *
 * Does NOT modify `/mcp` tool responses, execution logs, or the grounding
 * index, and preserves every restaurant ID, dish ID, price, rating, spice
 * level, prep time, allergen list, safety warning, and untrusted description.
 */
export function compactToolPayloadForModel(
  toolName: string,
  payload: Record<string, unknown>
): Record<string, unknown> {
  if (toolName === "search_restaurants" && Array.isArray(payload.restaurants)) {
    const hasUnverifiedAllergens =
      Array.isArray(payload.unverified_allergens) &&
      payload.unverified_allergens.length > 0;

    return {
      ...payload,
      restaurants: payload.restaurants.map((raw) => {
        if (!raw || typeof raw !== "object") return raw;
        const {
          eta_is_estimate: _etaEst,
          eta_label: _etaLbl,
          sample_safe_dishes,
          ...rest
        } = raw as Record<string, unknown>;

        const compactSamples = Array.isArray(sample_safe_dishes)
          ? sample_safe_dishes.slice(0, 3).map((sRaw) => {
              if (!sRaw || typeof sRaw !== "object") return sRaw;
              if (hasUnverifiedAllergens) return sRaw;
              const { allergen_verification_status: _avs, ...sRest } =
                sRaw as Record<string, unknown>;
              return sRest;
            })
          : sample_safe_dishes;

        return {
          ...rest,
          sample_safe_dishes: compactSamples,
        };
      }),
    };
  }

  if (toolName === "get_menu" && Array.isArray(payload.dishes)) {
    const userConstraints = payload.user_constraints as
      | { unverified_allergens?: unknown[] }
      | undefined;
    const hasUnverifiedAllergens =
      Array.isArray(userConstraints?.unverified_allergens) &&
      userConstraints.unverified_allergens.length > 0;

    return {
      ...payload,
      dishes: payload.dishes.map((raw) => {
        if (!raw || typeof raw !== "object") return raw;
        const dish = raw as Record<string, unknown>;
        const out: Record<string, unknown> = { ...dish };
        if (
          !hasUnverifiedAllergens &&
          out.allergen_verification_status === "verified_by_dataset"
        ) {
          delete out.allergen_verification_status;
        }
        if (Array.isArray(out.blocked_reasons) && out.blocked_reasons.length === 0) {
          delete out.blocked_reasons;
        }
        return out;
      }),
    };
  }

  return payload;
}

export interface ConnectedMcpBridge {
  tools: ToolSet;
  toolNames: string[];
  logs: McpToolExecutionLog[];
  groundingIndex: GroundingIndex;
  close: () => Promise<void>;
}

/**
 * Connects to the real remote Streamable HTTP MCP endpoint (`/mcp`) using the
 * official `@modelcontextprotocol/sdk` Client and exposes its tools to AI SDK.
 *
 * The Bearer token stays strictly server-side and is never exposed in outputs.
 */
export async function connectMcpToolBridge(params: {
  mcpUrl: string;
  bearerToken: string;
  initialGroundingIndex?: GroundingIndex;
  customFetch?: typeof fetch;
}): Promise<ConnectedMcpBridge> {
  const { mcpUrl, bearerToken, initialGroundingIndex, customFetch } = params;

  const client = new Client({
    name: "twiggy-genie-agent",
    version: "1.0.0",
  });

  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    fetch: customFetch,
    requestInit: {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
  });

  await client.connect(transport);

  const logs: McpToolExecutionLog[] = [];
  const groundingIndex = initialGroundingIndex ?? createGroundingIndex();
  const { tools: mcpTools } = await client.listTools();
  const toolSet: ToolSet = {};
  const toolNames: string[] = [];

  for (const mcpTool of mcpTools) {
    toolNames.push(mcpTool.name);
    const inputJsonSchema =
      mcpTool.inputSchema && typeof mcpTool.inputSchema === "object"
        ? (mcpTool.inputSchema as Record<string, unknown>)
        : { type: "object", properties: {} };

    toolSet[mcpTool.name] = tool({
      description: mcpTool.description ?? `Twiggy Genie MCP tool: ${mcpTool.name}`,
      inputSchema: jsonSchema<Record<string, unknown>>(inputJsonSchema),
      execute: async (args) => {
        const startedAt = Date.now();
        const safeArgs =
          args && typeof args === "object"
            ? (args as Record<string, unknown>)
            : {};

        try {
          const result = await client.callTool({
            name: mcpTool.name,
            arguments: safeArgs,
          });

          const isError = Boolean(result.isError);
          let payload: Record<string, unknown> = {};

          if (
            !isError &&
            result.structuredContent &&
            typeof result.structuredContent === "object"
          ) {
            payload = result.structuredContent as Record<string, unknown>;
          } else {
            const firstContent = Array.isArray(result.content)
              ? (result.content[0] as { type?: string; text?: string } | undefined)
              : undefined;
            if (firstContent?.text) {
              try {
                payload = JSON.parse(firstContent.text) as Record<string, unknown>;
              } catch {
                payload = { message: firstContent.text };
              }
            }
          }

          const durationMs = Date.now() - startedAt;
          const outputSummary = summarizeMcpToolOutput(
            mcpTool.name,
            payload,
            isError
          );
          logs.push({
            toolName: mcpTool.name,
            input: sanitizeForDisplay(safeArgs) as Record<string, unknown>,
            outputSummary,
            isError,
            durationMs,
          });
          recordToolGroundingFacts(groundingIndex, mcpTool.name, payload, isError);

          if (isError) {
            return {
              is_error: true,
              summary: outputSummary,
              ...payload,
            };
          }

          return compactToolPayloadForModel(mcpTool.name, payload);
        } catch (err) {
          const durationMs = Date.now() - startedAt;
          const message =
            err instanceof Error ? err.message : "MCP tool transport error";
          logs.push({
            toolName: mcpTool.name,
            input: sanitizeForDisplay(safeArgs) as Record<string, unknown>,
            outputSummary: `TRANSPORT_ERROR: ${message}`,
            isError: true,
            durationMs,
          });
          return {
            is_error: true,
            code: "MCP_TRANSPORT_ERROR",
            message: "Unable to complete the request via the ordering service.",
          };
        }
      },
    });
  }

  return {
    tools: toolSet,
    toolNames,
    logs,
    groundingIndex,
    close: async () => {
      await client.close().catch(() => {});
    },
  };
}
