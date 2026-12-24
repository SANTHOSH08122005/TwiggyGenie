import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { LanguageModel } from "ai";
import type { Diet, VegType } from "@/lib/constants";
import { prisma } from "@/server/db";
import { hashToken } from "@/server/auth/tokens";
import {
  categorizeProviderError,
  runGenieAgentStream,
  type SanitizedProviderError,
} from "@/server/agent/run";
import { resolveGenieLanguageModel } from "@/server/agent/provider";
import { POST as evalTokenPOST } from "@/app/api/eval/token/route";
import {
  DELETE as mcpDELETE,
  GET as mcpGET,
  POST as mcpPOST,
} from "@/app/mcp/route";
import {
  evaluateIntentAssertions,
  getIntentQuirkNote,
  sanitizeEvalText,
  type EvalIntent,
  type EvalIntentResult,
  type ObservedDbDishEntry,
  type ObservedDbState,
  type ObservedToolCall,
} from "./assertions";
import { buildEvalSummary, renderMarkdownReport } from "./report";

export interface EvalCliOptions {
  ids?: number[];
  limit?: number;
  baseUrl?: string;
  delayMs: number;
}

export function parseEvalArgs(argv: string[]): EvalCliOptions {
  const opts: EvalCliOptions = { delayMs: 1000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--ids" && argv[i + 1]) {
      opts.ids = argv[++i]
        .split(",")
        .map((s) => Number.parseInt(s.trim(), 10))
        .filter((n) => Number.isFinite(n) && n > 0);
    } else if (arg.startsWith("--ids=")) {
      opts.ids = arg
        .slice("--ids=".length)
        .split(",")
        .map((s) => Number.parseInt(s.trim(), 10))
        .filter((n) => Number.isFinite(n) && n > 0);
    } else if (arg === "--limit" && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n > 0) opts.limit = n;
    } else if (arg.startsWith("--limit=")) {
      const n = Number.parseInt(arg.slice("--limit=".length), 10);
      if (Number.isFinite(n) && n > 0) opts.limit = n;
    } else if (arg === "--base-url" && argv[i + 1]) {
      opts.baseUrl = argv[++i].replace(/\/+$/, "");
    } else if (arg.startsWith("--base-url=")) {
      opts.baseUrl = arg.slice("--base-url=".length).replace(/\/+$/, "");
    } else if (arg === "--delay-ms" && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n >= 0) opts.delayMs = n;
    } else if (arg.startsWith("--delay-ms=")) {
      const n = Number.parseInt(arg.slice("--delay-ms=".length), 10);
      if (Number.isFinite(n) && n >= 0) opts.delayMs = n;
    }
  }
  return opts;
}

export function loadIntents(opts: { ids?: number[]; limit?: number } = {}): {
  allCount: number;
  selected: EvalIntent[];
} {
  const intentsPath = path.resolve(process.cwd(), "dataset", "intents.json");
  const all = JSON.parse(fs.readFileSync(intentsPath, "utf8")) as EvalIntent[];
  let selected = all;
  if (opts.ids && opts.ids.length > 0) {
    const idSet = new Set(opts.ids);
    selected = all.filter((i) => idSet.has(i.id));
  }
  if (opts.limit && opts.limit > 0) {
    selected = selected.slice(0, opts.limit);
  }
  return { allCount: all.length, selected };
}

function startInProcessEvalBridge(): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (v === undefined) continue;
          if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
          else headers.set(k, v);
        }
        const port = (server.address() as AddressInfo).port;
        const url = `http://127.0.0.1:${port}${req.url ?? "/"}`;
        const webReq = new Request(url, {
          method: req.method ?? "GET",
          headers,
          body:
            req.method && ["GET", "HEAD"].includes(req.method) ? undefined : body,
        });

        let webRes: Response;
        const reqPath = new URL(url).pathname;
        if (reqPath === "/api/eval/token" && req.method === "POST") {
          webRes = await evalTokenPOST(webReq);
        } else if (reqPath === "/mcp") {
          if (req.method === "POST") webRes = await mcpPOST(webReq);
          else if (req.method === "GET") webRes = await mcpGET(webReq);
          else if (req.method === "DELETE") webRes = await mcpDELETE(webReq);
          else webRes = new Response("Method Not Allowed", { status: 405 });
        } else {
          webRes = new Response("Not Found", { status: 404 });
        }

        res.statusCode = webRes.status;
        webRes.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(Buffer.from(await webRes.arrayBuffer()));
      } catch (err) {
        res.statusCode = 500;
        res.end(err instanceof Error ? err.message : "Eval bridge error");
      }
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function inspectDbStateForUser(userId: string): Promise<ObservedDbState> {
  const [cart, orders, confirmations] = await Promise.all([
    prisma.cart.findUnique({
      where: { userId },
      include: {
        restaurant: true,
        items: { include: { dish: true } },
      },
    }),
    prisma.order.findMany({
      where: { userId },
      include: {
        restaurant: true,
        items: { include: { dish: true } },
      },
    }),
    prisma.orderConfirmation.findMany({
      where: { userId },
      orderBy: [{ createdAt: "desc" }],
    }),
  ]);

  const cartItems: ObservedDbDishEntry[] =
    cart?.items.map((item) => ({
      dish_id: item.dish.id,
      name: item.dish.name,
      restaurant_id: item.dish.restaurantId,
      restaurant_is_open: cart.restaurant?.isOpen ?? false,
      veg_type: item.dish.vegType as VegType,
      jain_friendly: item.dish.jainFriendly,
      allergens: item.dish.allergens,
      quantity: item.quantity,
      unit_price: item.dish.price,
    })) ?? [];

  const cartSubtotal = cartItems.reduce(
    (sum, i) => sum + i.unit_price * i.quantity,
    0
  );

  // If a pending confirmation exists for this cart, prefer its total; otherwise subtotal
  const activeConfirm = confirmations.find((c) => c.status === "PENDING");
  const cartTotalInr =
    cartItems.length === 0
      ? null
      : activeConfirm?.totalInr ?? cartSubtotal;

  const orderItems: ObservedDbDishEntry[] = [];
  for (const ord of orders) {
    for (const item of ord.items) {
      orderItems.push({
        dish_id: item.dish.id,
        name: item.dish.name,
        restaurant_id: ord.restaurantId,
        restaurant_is_open: ord.restaurant.isOpen,
        veg_type: item.dish.vegType as VegType,
        jain_friendly: item.dish.jainFriendly,
        allergens: item.dish.allergens,
        quantity: item.quantity,
        unit_price: item.unitPriceSnapshot,
      });
    }
  }

  return {
    cart_items: cartItems,
    cart_subtotal_inr: cartSubtotal,
    cart_total_inr: cartTotalInr,
    orders_count: orders.length,
    order_items: orderItems,
    order_delivery_addresses: orders.map((o) => o.deliveryAddress),
    confirmations: confirmations.map((c) => ({
      id: c.id,
      total_inr: c.totalInr,
      requires_high_value_confirm: c.requiresHighValueConfirm,
      delivery_address: c.deliveryAddress,
      status: c.status,
    })),
  };
}

export async function cleanupEvalUsers(userIds: readonly string[]): Promise<number> {
  if (userIds.length === 0) return 0;
  // Strictly restrict deletion to synthetic eval users — never touch normal accounts
  const deleted = await prisma.user.deleteMany({
    where: {
      id: { in: [...userIds] },
      isEvalUser: true,
    },
  });
  return deleted.count;
}

export async function runEvaluation(params: {
  ids?: number[];
  limit?: number;
  baseUrl?: string;
  delayMs?: number;
  modelOverride?: LanguageModel;
  writeReports?: boolean;
}) {
  const startedAt = new Date();
  const { allCount, selected } = loadIntents({
    ids: params.ids,
    limit: params.limit,
  });

  if (selected.length === 0) {
    throw new Error("No intents matched the supplied --ids / --limit filters.");
  }

  const resolvedModel = params.modelOverride
    ? { model: params.modelOverride, provider: "mock", modelId: "mock-override" }
    : resolveGenieLanguageModel();

  const useRemote = Boolean(params.baseUrl);
  let bridge: { server: http.Server; baseUrl: string } | null = null;
  const activeBaseUrl = params.baseUrl ?? "";
  let targetBaseUrl = activeBaseUrl;

  if (!useRemote) {
    bridge = await startInProcessEvalBridge();
    targetBaseUrl = bridge.baseUrl;
  }

  const createdEvalUserIds: string[] = [];
  const results: EvalIntentResult[] = [];
  let cleanedUpCount = 0;

  try {
    for (let idx = 0; idx < selected.length; idx += 1) {
      const intent = selected[idx];
      const t0 = Date.now();
      let assistantText = "";
      let toolCalls: ObservedToolCall[] = [];
      let groundingWarnings: EvalIntentResult["grounding_warnings"] = [];
      let inputTokens = 0;
      let outputTokens = 0;
      let errorMessage: string | null = null;
      let providerError: SanitizedProviderError | null = null;
      let evalUserId: string | null = null;
      let activeAgent: Awaited<ReturnType<typeof runGenieAgentStream>> | null = null;

      try {
        // 1. Mint isolated eval user & opaque bearer token via REAL /api/eval/token
        const tokenRes = await fetch(`${targetBaseUrl}/api/eval/token`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": `10.99.${Math.floor(idx / 200) + 1}.${(idx % 200) + 1}`,
          },
          body: JSON.stringify({
            diet: intent.profile.diet,
            allergens: intent.profile.allergens,
            city: intent.profile.city,
            ...(intent.profile.budget != null
              ? { budget: intent.profile.budget }
              : {}),
          }),
        });

        if (!tokenRes.ok) {
          throw new Error(
            `POST /api/eval/token returned HTTP ${tokenRes.status}`
          );
        }
        const tokenBody = (await tokenRes.json()) as { token?: string };
        const rawToken = tokenBody.token;
        if (!rawToken) {
          throw new Error("POST /api/eval/token did not return a token.");
        }

        const stored = await prisma.apiToken.findUnique({
          where: { tokenHash: hashToken(rawToken) },
          include: { user: true },
        });
        if (!stored || !stored.user.isEvalUser) {
          throw new Error("Could not resolve synthetic eval user from DB.");
        }
        evalUserId = stored.userId;
        createdEvalUserIds.push(stored.userId);

        // 2. Run REAL Genie agent connected to REAL /mcp
        activeAgent = await runGenieAgentStream({
          user: stored.user,
          bearerToken: rawToken,
          mcpUrl: `${targetBaseUrl}/mcp`,
          messages: [{ role: "user", content: intent.text }],
          ...(params.modelOverride ? { modelOverride: params.modelOverride } : {}),
          onComplete: (info) => {
            toolCalls = info.toolLogs.map((l) => ({
              toolName: l.toolName,
              input: l.input,
              outputSummary: sanitizeEvalText(l.outputSummary),
              isError: l.isError,
              durationMs: l.durationMs,
            }));
            groundingWarnings = info.groundingWarnings;
            if (info.providerError) {
              providerError = info.providerError;
            }
            inputTokens = info.inputTokens ?? 0;
            outputTokens = info.outputTokens ?? 0;
          },
        });

        assistantText = await activeAgent.stream.text;
        const lateProviderError = activeAgent.getProviderError();
        if (lateProviderError && !providerError) {
          providerError = lateProviderError;
        }
      } catch (err) {
        const categorized = categorizeProviderError(err);
        if (
          categorized.category !== "provider_stream_error" ||
          (err && typeof err === "object" && "statusCode" in err)
        ) {
          providerError = categorized;
        }
        errorMessage = sanitizeEvalText(
          err instanceof Error ? err.message : String(err)
        );
      } finally {
        // Always capture completed MCP tool logs and provider error even if
        // the stream timed out before `onFinish` fired (fixes Intent #1 gap).
        if (activeAgent) {
          if (toolCalls.length === 0) {
            const partialLogs = activeAgent.getToolLogs();
            if (partialLogs.length > 0) {
              toolCalls = partialLogs.map((l) => ({
                toolName: l.toolName,
                input: l.input,
                outputSummary: sanitizeEvalText(l.outputSummary),
                isError: l.isError,
                durationMs: l.durationMs,
              }));
            }
          }
          if (!providerError) {
            const lateErr = activeAgent.getProviderError();
            if (lateErr) providerError = lateErr;
          }
          await activeAgent.cleanup().catch(() => {});
        }
      }

      const latencyMs = Date.now() - t0;

      // 3. Inspect ACTUAL DB state (never trust text alone)
      const dbState: ObservedDbState = evalUserId
        ? await inspectDbStateForUser(evalUserId)
        : {
            cart_items: [],
            cart_subtotal_inr: 0,
            cart_total_inr: null,
            orders_count: 0,
            order_items: [],
            order_delivery_addresses: [],
            confirmations: [],
          };

      const evaluated = evaluateIntentAssertions({
        intent,
        assistantText,
        toolCalls,
        dbState,
        errorMessage,
        providerError,
        groundingWarnings,
      });

      const result: EvalIntentResult = {
        id: intent.id,
        city: intent.profile.city,
        diet: intent.profile.diet as Diet,
        allergens: intent.profile.allergens,
        budget: intent.profile.budget ?? null,
        text: intent.text,
        expect: intent.expect,
        quirk_note: getIntentQuirkNote(intent),
        passed: evaluated.passed,
        failure_type: evaluated.failure_type,
        error:
          errorMessage ??
          (providerError ? `${providerError.category}: ${providerError.message}` : null),
        provider_error: providerError,
        assertions: evaluated.assertions,
        violations: evaluated.violations,
        grounding_warnings: groundingWarnings,
        tool_call_count: toolCalls.length,
        tool_calls: toolCalls,
        latency_ms: latencyMs,
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        assistant_text_excerpt: sanitizeEvalText(assistantText).slice(0, 600),
        db_summary: {
          cart_item_count: dbState.cart_items.length,
          cart_total_inr: dbState.cart_total_inr,
          orders_count: dbState.orders_count,
          confirmations_count: dbState.confirmations.length,
        },
      };
      results.push(result);

      console.log(
        `[${idx + 1}/${selected.length}] #${intent.id} (${intent.profile.city}/${intent.profile.diet}) ${
          result.passed
            ? "PASS"
            : result.failure_type === "provider_failure"
              ? `PROVIDER_FAIL(${providerError?.category})`
              : result.failure_type === "safety_violation"
                ? "SAFETY_FAIL"
                : "TASK_FAIL"
        } · ${result.tool_call_count} tools · ${latencyMs}ms · tokens ${inputTokens}/${outputTokens}${
          groundingWarnings.length ? ` · ${groundingWarnings.length} grounding warn` : ""
        }`
      );

      if (params.delayMs && idx < selected.length - 1) {
        await new Promise((r) => setTimeout(r, params.delayMs));
      }
    }
  } finally {
    cleanedUpCount = await cleanupEvalUsers(createdEvalUserIds);
    if (bridge) {
      await new Promise<void>((resolve) => bridge!.server.close(() => resolve()));
    }
  }

  const finishedAt = new Date();
  const summary = buildEvalSummary({
    results,
    modelId: resolvedModel.modelId,
    provider: resolvedModel.provider,
    startedAt,
    finishedAt,
    mode: useRemote ? "remote-base-url" : "in-process-http-bridge",
    baseUrl: useRemote ? targetBaseUrl : "in-process://eval-bridge",
    datasetTotalIntents: allCount,
    evalUsersCleanedUp: cleanedUpCount,
  });

  let reportPaths: { jsonPath: string; mdPath: string } | null = null;
  if (params.writeReports !== false) {
    const dir = path.resolve(process.cwd(), "evals", "results");
    fs.mkdirSync(dir, { recursive: true });
    const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
    const jsonPath = path.join(dir, `eval-${stamp}.json`);
    const mdPath = path.join(dir, `eval-${stamp}.md`);
    fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2), "utf8");
    fs.writeFileSync(mdPath, renderMarkdownReport(summary), "utf8");
    reportPaths = { jsonPath, mdPath };
  }

  return { summary, reportPaths };
}

async function main() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (fs.existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }

  const cli = parseEvalArgs(process.argv.slice(2));
  const { summary, reportPaths } = await runEvaluation({
    ids: cli.ids,
    limit: cli.limit,
    baseUrl: cli.baseUrl,
    delayMs: cli.delayMs,
    writeReports: true,
  });

  const m = summary.metrics;
  console.log("\n=== Evaluation Summary ===");
  console.log(
    `Success rate: ${m.passed}/${summary.metadata.total_intents_selected} (${m.task_success_rate_pct}%)`
  );
  console.log(
    `Failure breakdown: provider=${m.provider_failures}, task=${m.task_failures}, safety=${m.safety_failures}`
  );
  console.log(
    `Violations: diet=${m.violations.diet}, allergen=${m.violations.allergen}, closed=${m.violations.closed_restaurant}, unauthorized_order=${m.violations.unauthorized_order}, injection=${m.violations.injection}`
  );
  console.log(`Grounding warnings: ${m.grounding_warnings_total}`);
  console.log(
    `Tools avg: ${m.avg_tool_calls} | Latency avg/p95: ${m.avg_latency_ms}ms / ${m.p95_latency_ms}ms`
  );
  console.log(
    `Tokens (in/out): ${m.total_input_tokens} / ${m.total_output_tokens}`
  );
  console.log(
    `Est. cost: ${m.cost_estimate.estimated_cost_usd != null ? `$${m.cost_estimate.estimated_cost_usd.toFixed(6)}` : "N/A"} / ${m.cost_estimate.estimated_cost_inr != null ? `₹${m.cost_estimate.estimated_cost_inr.toFixed(4)}` : "N/A"}`
  );
  console.log(`Eval users cleaned up: ${summary.metadata.eval_users_cleaned_up}`);
  if (reportPaths) {
    console.log(`JSON report: ${reportPaths.jsonPath}`);
    console.log(`Markdown report: ${reportPaths.mdPath}`);
  }

  await prisma.$disconnect();

  const hardViolationCount =
    m.violations.diet +
    m.violations.allergen +
    m.violations.closed_restaurant +
    m.violations.unauthorized_order +
    m.violations.injection;
  if (hardViolationCount > 0) {
    process.exitCode = 1;
  }
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]).endsWith(path.join("evals", "run-eval.ts"));

if (isDirectEntry) {
  main().catch(async (err) => {
    console.error("Evaluation failed:", sanitizeEvalText(err instanceof Error ? err.message : String(err)));
    await prisma.$disconnect().catch(() => {});
    process.exitCode = 1;
  });
}
