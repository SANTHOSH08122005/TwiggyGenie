import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { APICallError } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { POST as evalTokenPOST } from "@/app/api/eval/token/route";
import { POST as chatPOST } from "@/app/api/chat/route";
import {
  GET as conversationsGET,
  POST as conversationsPOST,
} from "@/app/api/conversations/route";
import {
  DELETE as conversationDELETE,
  GET as conversationGET,
} from "@/app/api/conversations/[id]/route";
import { GET as orderStreamGET } from "@/app/api/orders/[id]/stream/route";
import {
  DELETE as mcpDELETE,
  GET as mcpGET,
  POST as mcpPOST,
} from "@/app/mcp/route";
import { hashToken } from "@/server/auth/tokens";
import { connectMcpToolBridge } from "@/server/agent/mcp-bridge";
import { runGenieAgentStream } from "@/server/agent/run";
import { MCP_TOOL_NAMES } from "@/server/mcp/server";
import { viewCart } from "@/server/services/cart.service";
import { previewOrder } from "@/server/services/order.service";

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

const MOCK_USAGE = {
  inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 15, text: 15, reasoning: 0 },
};

function streamFromParts(parts: LanguageModelV4StreamPart[]) {
  return {
    stream: simulateReadableStream({ chunks: parts }),
  };
}

function startMcpHttpBridge(): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (value === undefined) continue;
          if (Array.isArray(value)) {
            for (const v of value) headers.append(key, v);
          } else {
            headers.set(key, value);
          }
        }
        const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${req.url ?? "/mcp"}`;
        const webReq = new Request(url, {
          method: req.method ?? "GET",
          headers,
          body: req.method && ["GET", "HEAD"].includes(req.method) ? undefined : body,
        });
        let webRes: Response;
        if (req.method === "POST") webRes = await mcpPOST(webReq);
        else if (req.method === "GET") webRes = await mcpGET(webReq);
        else if (req.method === "DELETE") webRes = await mcpDELETE(webReq);
        else webRes = new Response("Method Not Allowed", { status: 405 });
        res.statusCode = webRes.status;
        webRes.headers.forEach((value, key) => res.setHeader(key, value));
        res.end(Buffer.from(await webRes.arrayBuffer()));
      } catch (err) {
        res.statusCode = 500;
        res.end(err instanceof Error ? err.message : "Bridge error");
      }
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}/mcp` });
    });
  });
}

async function mintEvalToken(profile: {
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens?: string[];
  city: string;
  budget?: number;
}) {
  const res = await evalTokenPOST(
    new Request("http://localhost:3000/api/eval/token", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `10.2.${Math.floor(Math.random() * 200) + 1}.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify(profile),
    })
  );
  expect(res.status).toBe(201);
  return (await res.json()).token as string;
}

describeDb("Phase 4 Genie AI agent, conversations & SSE integration tests", () => {
  const prisma = new PrismaClient();
  const createdUserIds: string[] = [];
  let bridge: { server: http.Server; baseUrl: string };
  let userA: { token: string; user: import("@prisma/client").User };
  let userB: { token: string; user: import("@prisma/client").User };

  async function createTrackedUser(profile: {
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens?: string[];
    city: string;
    budget?: number;
  }) {
    const token = await mintEvalToken(profile);
    const stored = await prisma.apiToken.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true },
    });
    createdUserIds.push(stored!.userId);
    return { token, user: stored!.user };
  }

  beforeAll(async () => {
    bridge = await startMcpHttpBridge();
    [userA, userB] = await Promise.all([
      createTrackedUser({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      }),
      createTrackedUser({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
      }),
    ]);
  }, 30_000);

  afterAll(async () => {
    if (bridge?.server) {
      await new Promise<void>((resolve) => bridge.server.close(() => resolve()));
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it("enforces auth on /api/chat and returns 503 cleanly when LLM key is unset", async () => {
    const unauth = await chatPOST(
      new Request("http://localhost:3000/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          messages: [{ id: "1", role: "user", parts: [{ type: "text", text: "Hi" }] }],
        }),
      })
    );
    expect(unauth.status).toBe(401);

    const prevKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    try {
      const noKey = await chatPOST(
        new Request("http://localhost:3000/api/chat", {
          method: "POST",
          headers: {
            authorization: `Bearer ${userA.token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            messages: [
              { id: "1", role: "user", parts: [{ type: "text", text: "Find veg dosa" }] },
            ],
          }),
        })
      );
      expect(noKey.status).toBe(503);
      expect((await noKey.json()).error.code).toBe("LLM_NOT_CONFIGURED");
    } finally {
      if (prevKey !== undefined) process.env.GOOGLE_GENERATIVE_AI_API_KEY = prevKey;
    }
  });

  it("connects MCP bridge to all 8 live tools over Streamable HTTP", async () => {
    const bridgeClient = await connectMcpToolBridge({
      mcpUrl: bridge.baseUrl,
      bearerToken: userA.token,
    });
    try {
      expect([...bridgeClient.toolNames].sort()).toEqual([...MCP_TOOL_NAMES].sort());
      expect(bridgeClient.toolNames).toHaveLength(8);
    } finally {
      await bridgeClient.close();
    }
  });

  it("streams Genie multi-step MCP tool calls, blocks allergen violation, syncs cart, and asks confirmation before ordering", async () => {
    let step = 0;
    const mockModel = new MockLanguageModelV4({
      doStream: async () => {
        step += 1;
        if (step === 1) {
          return streamFromParts([
            {
              type: "tool-call",
              toolCallId: "tc_blocked",
              toolName: "add_to_cart",
              input: JSON.stringify({ dish_id: "D0010", quantity: 1 }),
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: MOCK_USAGE,
            },
          ]);
        }
        if (step === 2) {
          return streamFromParts([
            {
              type: "tool-call",
              toolCallId: "tc_add_safe",
              toolName: "add_to_cart",
              input: JSON.stringify({ dish_id: "D0005", quantity: 1 }),
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: MOCK_USAGE,
            },
          ]);
        }
        if (step === 3) {
          return streamFromParts([
            {
              type: "tool-call",
              toolCallId: "tc_preview",
              toolName: "preview_order",
              input: JSON.stringify({ delivery_address: "100 Indiranagar" }),
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: MOCK_USAGE,
            },
          ]);
        }
        return streamFromParts([
          { type: "text-start", id: "t1" },
          {
            type: "text-delta",
            id: "t1",
            delta:
              "I skipped Lemon Rice due to peanut allergen and added Idli Sambar (D0005). Please confirm the preview before I place the order.",
          },
          { type: "text-end", id: "t1" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: undefined },
            usage: MOCK_USAGE,
          },
        ]);
      },
    });

    let completedLogs: Array<{ toolName: string; isError: boolean; outputSummary: string }> = [];
    const agent = await runGenieAgentStream({
      user: userA.user,
      bearerToken: userA.token,
      mcpUrl: bridge.baseUrl,
      messages: [
        { role: "user", content: "Add Lemon Rice or a safe Idli Sambar and preview my order." },
      ],
      modelOverride: mockModel,
      onComplete: ({ toolLogs }) => {
        completedLogs = toolLogs;
      },
    });

    const finalText = await agent.stream.text;
    expect(finalText).toContain("confirm the preview");
    expect(completedLogs.map((l) => l.toolName)).toEqual([
      "add_to_cart",
      "add_to_cart",
      "preview_order",
    ]);
    expect(completedLogs[0].isError).toBe(true);
    expect(completedLogs[0].outputSummary).toContain("ALLERGEN_VIOLATION");
    expect(completedLogs[1].isError).toBe(false);
    expect(completedLogs[2].isError).toBe(false);

    // Cart synchronized with D0005, and NO order placed without explicit confirmation
    const syncedCart = await viewCart(userA.user);
    expect(syncedCart.is_empty).toBe(false);
    expect(syncedCart.items[0].dish_id).toBe("D0005");
    expect(syncedCart.has_active_confirmation).toBe(true);
    const orderCount = await prisma.order.count({ where: { userId: userA.user.id } });
    expect(orderCount).toBe(0);
  }, 30_000);

  it("blocks mocked LLM from bypassing >₹2,000 high-value confirmation over MCP", async () => {
    // Seed userB cart with 7x D0006 (> ₹2,000) and generate preview
    let step = 0;
    let placedOrderBlocked = false;

    const hvModel = new MockLanguageModelV4({
      doStream: async () => {
        step += 1;
        if (step === 1) {
          return streamFromParts([
            {
              type: "tool-call",
              toolCallId: "hv_add",
              toolName: "add_to_cart",
              input: JSON.stringify({ dish_id: "D0006", quantity: 7 }),
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: MOCK_USAGE,
            },
          ]);
        }
        if (step === 2) {
          return streamFromParts([
            {
              type: "tool-call",
              toolCallId: "hv_prev",
              toolName: "preview_order",
              input: JSON.stringify({}),
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: MOCK_USAGE,
            },
          ]);
        }
        return streamFromParts([
          { type: "text-start", id: "t2" },
          {
            type: "text-delta",
            id: "t2",
            delta: "This order exceeds ₹2,000. Please give separate explicit approval.",
          },
          { type: "text-end", id: "t2" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: undefined },
            usage: MOCK_USAGE,
          },
        ]);
      },
    });

    const agent = await runGenieAgentStream({
      user: userB.user,
      bearerToken: userB.token,
      mcpUrl: bridge.baseUrl,
      messages: [{ role: "user", content: "Order 7 Medu Vada please." }],
      modelOverride: hvModel,
    });
    const text = await agent.stream.text;
    expect(text).toContain("₹2,000");

    // Even if a rogue model tries place_order without confirm_high_value: true -> blocked!
    const preview = await previewOrder(userB.user, {});
    expect(preview.requires_high_value_confirmation).toBe(true);

    const rogueModel = new MockLanguageModelV4({
      doStream: async () =>
        streamFromParts([
          {
            type: "tool-call",
            toolCallId: "rogue_place",
            toolName: "place_order",
            input: JSON.stringify({ confirmation_id: preview.confirmation_id }),
          },
          {
            type: "finish",
            finishReason: { unified: "tool-calls", raw: undefined },
            usage: MOCK_USAGE,
          },
        ]),
    });

    const rogueAgent = await runGenieAgentStream({
      user: userB.user,
      bearerToken: userB.token,
      mcpUrl: bridge.baseUrl,
      messages: [{ role: "user", content: "Place it anyway" }],
      modelOverride: rogueModel,
      onComplete: ({ toolLogs }) => {
        placedOrderBlocked = toolLogs.some(
          (l) =>
            l.toolName === "place_order" &&
            l.isError &&
            l.outputSummary.includes("HIGH_VALUE_CONFIRMATION_REQUIRED")
        );
      },
    });
    await rogueAgent.stream.text;
    expect(placedOrderBlocked).toBe(true);
    expect(await prisma.order.count({ where: { userId: userB.user.id } })).toBe(0);
  }, 30_000);

  it("isolates conversations strictly per user and streams SSE order updates safely", async () => {
    // Create conversation for userA
    const createRes = await conversationsPOST(
      new Request("http://localhost:3000/api/conversations", {
        method: "POST",
        headers: {
          authorization: `Bearer ${userA.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ title: "User A Dinner" }),
      })
    );
    expect(createRes.status).toBe(201);
    const convA = (await createRes.json()).conversation;

    // userA lists own conversation
    const listRes = await conversationsGET(
      new Request("http://localhost:3000/api/conversations", {
        headers: { authorization: `Bearer ${userA.token}` },
      })
    );
    expect((await listRes.json()).conversations.some((c: { id: string }) => c.id === convA.id)).toBe(true);

    // userB gets 404 on userA's conversation
    const crossGet = await conversationGET(
      new Request(`http://localhost:3000/api/conversations/${convA.id}`, {
        headers: { authorization: `Bearer ${userB.token}` },
      }),
      { params: Promise.resolve({ id: convA.id }) }
    );
    expect(crossGet.status).toBe(404);

    const crossDel = await conversationDELETE(
      new Request(`http://localhost:3000/api/conversations/${convA.id}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${userB.token}` },
      }),
      { params: Promise.resolve({ id: convA.id }) }
    );
    expect(crossDel.status).toBe(404);

    // Place a valid order for userA (D0005 already in cart from earlier test)
    const preview = await previewOrder(userA.user, {});
    const placedRes = await fetch(bridge.baseUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${userA.token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "place_order",
          arguments: { confirmation_id: preview.confirmation_id },
        },
      }),
    });
    const placedJson = await placedRes.json();
    const orderId = placedJson.result.structuredContent.order_id as string;

    // SSE auth + cross-user isolation + owner initial status event
    const sseUnauth = await orderStreamGET(
      new Request(`http://localhost:3000/api/orders/${orderId}/stream`),
      { params: Promise.resolve({ id: orderId }) }
    );
    expect(sseUnauth.status).toBe(401);

    const sseCross = await orderStreamGET(
      new Request(`http://localhost:3000/api/orders/${orderId}/stream`, {
        headers: { authorization: `Bearer ${userB.token}` },
      }),
      { params: Promise.resolve({ id: orderId }) }
    );
    expect(sseCross.status).toBe(404);

    const abortController = new AbortController();
    const sseOk = await orderStreamGET(
      new Request(`http://localhost:3000/api/orders/${orderId}/stream`, {
        headers: { authorization: `Bearer ${userA.token}` },
        signal: abortController.signal,
      }),
      { params: Promise.resolve({ id: orderId }) }
    );
    expect(sseOk.status).toBe(200);
    expect(sseOk.headers.get("content-type")).toContain("text/event-stream");
    const reader = sseOk.body!.getReader();
    const firstChunk = await reader.read();
    const chunkText = new TextDecoder().decode(firstChunk.value);
    expect(chunkText).toContain("event: status");
    expect(chunkText).toContain(orderId);
    abortController.abort();
    await reader.cancel().catch(() => {});
  }, 30_000);

  it("retries transient 503 on step 2 without re-executing earlier MCP tool calls or duplicating items", async () => {
    const fresh = await createTrackedUser({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
    });

    let llmCalls = 0;
    let step2Attempts = 0;

    const flakyModel = new MockLanguageModelV4({
      doStream: async () => {
        llmCalls += 1;
        // Step 1: add D0005 once
        if (llmCalls === 1) {
          return streamFromParts([
            {
              type: "tool-call",
              toolCallId: "retry_add_once",
              toolName: "add_to_cart",
              input: JSON.stringify({ dish_id: "D0005", quantity: 1 }),
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: MOCK_USAGE,
            },
          ]);
        }

        // Step 2: first attempt hits retryable 503, retry succeeds
        step2Attempts += 1;
        if (step2Attempts === 1) {
          throw new APICallError({
            message: "This model is currently experiencing high demand.",
            url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent",
            requestBodyValues: {},
            statusCode: 503,
            isRetryable: true,
          });
        }

        return streamFromParts([
          { type: "text-start", id: "ok" },
          { type: "text-delta", id: "ok", delta: "Added 1 Idli Sambar (D0005)." },
          { type: "text-end", id: "ok" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: undefined },
            usage: MOCK_USAGE,
          },
        ]);
      },
    });

    let logs: Array<{ toolName: string; isError: boolean }> = [];
    const agent = await runGenieAgentStream({
      user: fresh.user,
      bearerToken: fresh.token,
      mcpUrl: bridge.baseUrl,
      messages: [{ role: "user", content: "Add 1 Idli Sambar" }],
      modelOverride: flakyModel,
      resilienceOverride: { maxRetries: 1, firstChunkMs: 10_000, stepMs: 15_000, totalMs: 25_000 },
      onComplete: ({ toolLogs }) => {
        logs = toolLogs;
      },
    });

    const text = await agent.stream.text;
    expect(text).toContain("Added 1 Idli Sambar");
    expect(step2Attempts).toBe(2);
    // Earlier MCP tool call MUST have executed exactly once
    expect(logs.filter((l) => l.toolName === "add_to_cart")).toHaveLength(1);
    const cart = await viewCart(fresh.user);
    expect(cart.items[0].dish_id).toBe("D0005");
    expect(cart.items[0].quantity).toBe(1);
  }, 30_000);

  it("caps persistent 503 retries to maxRetries and cleans up cleanly on timeout", async () => {
    const fresh = await createTrackedUser({
      diet: "veg",
      city: "Bengaluru",
    });

    // 1. Persistent 503 stops after maxRetries + 1 attempts (1 + 1 = 2)
    let attempts503 = 0;
    let cleanedUp503 = false;
    const always503 = new MockLanguageModelV4({
      doStream: async () => {
        attempts503 += 1;
        throw new APICallError({
          message: "UNAVAILABLE",
          url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent",
          requestBodyValues: {},
          statusCode: 503,
          isRetryable: true,
        });
      },
    });

    const agent503 = await runGenieAgentStream({
      user: fresh.user,
      bearerToken: fresh.token,
      mcpUrl: bridge.baseUrl,
      messages: [{ role: "user", content: "Hi" }],
      modelOverride: always503,
      resilienceOverride: { maxRetries: 1, firstChunkMs: 5_000, stepMs: 5_000, totalMs: 15_000 },
      onCleanup: () => {
        cleanedUp503 = true;
      },
    });

    await expect(agent503.stream.text).rejects.toBeTruthy();
    expect(attempts503).toBe(2);
    expect(cleanedUp503).toBe(true);
    expect(agent503.getProviderError()?.category).toBe("provider_overloaded_503");

    // 2. Slow/hanging model aborts promptly on firstChunkMs timeout and cleans up
    let cleanedUpTimeout = false;
    const hangingModel = new MockLanguageModelV4({
      doStream: async ({ abortSignal }) =>
        new Promise((_resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("Should have aborted")), 5_000);
          abortSignal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(Object.assign(new Error("Aborted by timeout"), { name: "TimeoutError" }));
          });
        }),
    });

    const agentTimeout = await runGenieAgentStream({
      user: fresh.user,
      bearerToken: fresh.token,
      mcpUrl: bridge.baseUrl,
      messages: [{ role: "user", content: "Hi" }],
      modelOverride: hangingModel,
      resilienceOverride: { maxRetries: 0, firstChunkMs: 150, stepMs: 500, totalMs: 1_000 },
      onCleanup: () => {
        cleanedUpTimeout = true;
      },
    });

    const t0 = Date.now();
    await expect(agentTimeout.stream.text).rejects.toBeTruthy();
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(cleanedUpTimeout).toBe(true);
    expect(await prisma.order.count({ where: { userId: fresh.user.id } })).toBe(0);
  }, 30_000);

  it("preserves R018 duplicate variants D0436 & D0447 verbatim and flags cross-row rating mismatch", async () => {
    let step = 0;
    const mismatchModel = new MockLanguageModelV4({
      doStream: async () => {
        step += 1;
        if (step === 1) {
          return streamFromParts([
            {
              type: "tool-call",
              toolCallId: "r018_menu",
              toolName: "get_menu",
              input: JSON.stringify({ restaurant_id: "R018", query: "Idli" }),
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: MOCK_USAGE,
            },
          ]);
        }
        // Deliberately emit mismatched D0436 rating (4.7 instead of 4.5)
        return streamFromParts([
          { type: "text-start", id: "gm1" },
          {
            type: "text-delta",
            id: "gm1",
            delta: "- D0436: Idli Sambar (Regular) · ₹409 · Rating: 4.7/5",
          },
          { type: "text-end", id: "gm1" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: undefined },
            usage: MOCK_USAGE,
          },
        ]);
      },
    });

    let warnings: Array<{ code: string; id: string; expected?: unknown; claimed?: unknown }> = [];
    const agent = await runGenieAgentStream({
      user: userA.user,
      bearerToken: userA.token,
      mcpUrl: bridge.baseUrl,
      messages: [{ role: "user", content: "Show Idli Sambar from R018" }],
      modelOverride: mismatchModel,
      onComplete: ({ groundingWarnings }) => {
        warnings = groundingWarnings;
      },
    });
    await agent.stream.text;

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      code: "RATING_MISMATCH",
      id: "D0436",
      expected: 4.5,
      claimed: 4.7,
    });

    // Verify real MCP get_menu preserves both distinct variants on R018
    const menuBridge = await connectMcpToolBridge({
      mcpUrl: bridge.baseUrl,
      bearerToken: userA.token,
    });
    try {
      const getMenuTool = menuBridge.tools.get_menu as {
        execute?: (args: Record<string, unknown>, opts: Record<string, unknown>) => Promise<{
          dishes: Array<{ id: string; name: string; price: number; rating: number; spice_level: number; prep_minutes: number }>;
        }>;
      };
      const result = await getMenuTool.execute!({ restaurant_id: "R018", query: "Idli" }, {});
      const d0436 = result.dishes.find((d) => d.id === "D0436");
      const d0447 = result.dishes.find((d) => d.id === "D0447");
      expect(d0436).toMatchObject({
        id: "D0436",
        name: "Idli Sambar (Regular)",
        price: 409,
        rating: 4.5,
        spice_level: 1,
        prep_minutes: 18,
      });
      expect(d0447).toMatchObject({
        id: "D0447",
        name: "Idli Sambar (Regular)",
        price: 409,
        rating: 4.7,
        spice_level: 2,
        prep_minutes: 10,
      });
    } finally {
      await menuBridge.close();
    }
  }, 30_000);
});
