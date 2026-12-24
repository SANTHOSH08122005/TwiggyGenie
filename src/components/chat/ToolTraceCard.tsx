"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Wrench,
  XCircle,
} from "lucide-react";

const REDACT_KEYS = new Set([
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

const MAX_DISPLAY_ARRAY_ITEMS = 30;

function redactObject(value: unknown, depth = 0): unknown {
  if (depth > 4 || value == null) return value;
  if (typeof value === "string") {
    return value.length > 350 ? `${value.slice(0, 350)}…` : value;
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const shown = value
      .slice(0, MAX_DISPLAY_ARRAY_ITEMS)
      .map((item) => redactObject(item, depth + 1));
    if (value.length > MAX_DISPLAY_ARRAY_ITEMS) {
      shown.push(`… (${value.length - MAX_DISPLAY_ARRAY_ITEMS} more items omitted)`);
    }
    return shown;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = REDACT_KEYS.has(k.toLowerCase()) ? "[REDACTED]" : redactObject(v, depth + 1);
  }
  return out;
}

function summarizeOutput(
  toolName: string,
  output: unknown,
  isError: boolean
): string {
  if (!output || typeof output !== "object") {
    return isError ? "Tool call failed" : "Completed";
  }
  const data = output as Record<string, unknown>;
  if (isError || data.is_error === true) {
    const code = typeof data.code === "string" ? data.code : "BLOCKED";
    const msg = typeof data.message === "string" ? data.message : "Action blocked";
    return `${code}: ${msg}`;
  }
  if (typeof data.summary === "string") return data.summary;

  switch (toolName) {
    case "search_restaurants": {
      const total = typeof data.total_found === "number" ? data.total_found : 0;
      if (total === 0 && typeof data.note === "string") return data.note;
      return `Found ${total} matching restaurant${total === 1 ? "" : "s"}`;
    }
    case "get_menu": {
      const rest = data.restaurant as { name?: string; id?: string } | undefined;
      const count = typeof data.total_dishes === "number" ? data.total_dishes : 0;
      return `Loaded ${count} dishes · ${rest?.name ?? rest?.id ?? "menu"}`;
    }
    case "add_to_cart": {
      const action = typeof data.action === "string" ? data.action : "updated";
      const cart = data.cart as { total_inr?: number; items?: unknown[] } | undefined;
      return `Cart ${action} · ₹${cart?.total_inr ?? 0} est. total`;
    }
    case "view_cart": {
      if (data.is_empty) return "Cart is empty";
      const count = Array.isArray(data.items) ? data.items.length : 0;
      return `${count} item${count === 1 ? "" : "s"} · ₹${data.total_inr ?? 0} est. total`;
    }
    case "preview_order": {
      const hv = data.requires_high_value_confirmation
        ? " · Extra approval needed (> ₹2,000)"
        : "";
      return `Preview ready · ₹${data.total_inr ?? 0}${hv}`;
    }
    case "place_order":
      return `Order ${data.order_id ?? ""} placed · ₹${data.total_inr ?? 0}`;
    case "track_order":
      return `${data.order_id ?? "Order"} · ${data.status ?? "unknown"}`;
    case "cancel_order":
      return `${data.order_id ?? "Order"} cancelled`;
    default:
      return "Completed";
  }
}

export interface ToolTraceProps {
  toolName: string;
  state: "running" | "success" | "error";
  input?: unknown;
  output?: unknown;
  summary?: string;
  durationMs?: number;
}

export function ToolTraceCard({
  toolName,
  state,
  input,
  output,
  summary,
  durationMs,
}: ToolTraceProps) {
  const [expanded, setExpanded] = useState(false);

  const outputObj =
    output && typeof output === "object" ? (output as Record<string, unknown>) : null;
  const isBlocked =
    state === "error" || Boolean(outputObj && outputObj.is_error === true);

  const displaySummary =
    summary ??
    (state === "running"
      ? "Running via MCP…"
      : summarizeOutput(toolName, output, isBlocked));

  return (
    <div
      className={`rounded-xl border text-xs transition ${
        state === "running"
          ? "border-orange-200 bg-orange-50/60"
          : isBlocked
            ? "border-amber-200 bg-amber-50/70"
            : "border-[#E7E3DC] bg-white"
      }`}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <div className="flex min-w-0 items-center gap-2">
          {state === "running" ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-orange-600" />
          ) : isBlocked ? (
            outputObj?.code ? (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0 text-red-600" />
            )
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
          )}
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#F2EEE7] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#141413]">
            <Wrench className="h-2.5 w-2.5 text-[#57534E]" />
            {toolName}
          </span>
          <span className="truncate text-[#57534E]">{displaySummary}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-stone-400">
          {durationMs !== undefined && <span>{durationMs}ms</span>}
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="space-y-2 border-t border-[#E7E3DC]/80 px-3 py-2.5">
          {input !== undefined && (
            <div>
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-stone-500">
                Input
              </p>
              <pre className="nice-scroll max-h-36 overflow-auto rounded-lg bg-[#FAF8F5] p-2 font-mono text-[11px] text-[#141413]">
                {JSON.stringify(redactObject(input), null, 2)}
              </pre>
            </div>
          )}
          {output !== undefined && (
            <div>
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-stone-500">
                Result
              </p>
              <pre className="nice-scroll max-h-48 overflow-auto rounded-lg bg-[#FAF8F5] p-2 font-mono text-[11px] text-[#141413]">
                {JSON.stringify(redactObject(output), null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
