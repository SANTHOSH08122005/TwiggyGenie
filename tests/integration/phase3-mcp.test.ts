import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { POST as evalTokenPOST } from "@/app/api/eval/token/route";
import {
  DELETE as mcpDELETE,
  GET as mcpGET,
  POST as mcpPOST,
} from "@/app/mcp/route";
import { hashToken } from "@/server/auth/tokens";
import { formatTimestampIst } from "@/lib/time";
import { MCP_TOOL_NAMES } from "@/server/mcp/server";

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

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
          body:
            req.method && ["GET", "HEAD"].includes(req.method)
              ? undefined
              : body,
        });

        let webRes: Response;
        if (req.method === "POST") webRes = await mcpPOST(webReq);
        else if (req.method === "GET") webRes = await mcpGET(webReq);
        else if (req.method === "DELETE") webRes = await mcpDELETE(webReq);
        else webRes = new Response("Method Not Allowed", { status: 405 });

        res.statusCode = webRes.status;
        webRes.headers.forEach((value, key) => {
          res.setHeader(key, value);
        });
        const respBuf = Buffer.from(await webRes.arrayBuffer());
        res.end(respBuf);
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

async function connectMcpClient(baseUrl: string, token: string): Promise<Client> {
  const client = new Client({
    name: "phase3-test-client",
    version: "1.0.0",
  });
  const transport = new StreamableHTTPClientTransport(new URL(baseUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
  await client.connect(transport);
  return client;
}

function parseToolPayload(result: Awaited<ReturnType<Client["callTool"]>>) {
  const textContent = (result.content as Array<{ type: string; text?: string }>)[0];
  const parsedText = JSON.parse(textContent.text ?? "{}");
  if (!result.isError && result.structuredContent) {
    expect(result.structuredContent).toEqual(parsedText);
  }
  return parsedText;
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
        "x-forwarded-for": `10.1.${Math.floor(Math.random() * 200) + 1}.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify(profile),
    })
  );
  expect(res.status).toBe(201);
  return (await res.json()).token as string;
}

describeDb("Phase 3 remote MCP server (/mcp) end-to-end integration tests", () => {
  const prisma = new PrismaClient();
  const createdUserIds: string[] = [];
  let bridge: { server: http.Server; baseUrl: string };
  let vegClient: Client;
  let jainClient: Client;
  let fishClient: Client;
  let nonvegClient: Client;
  let vegToken: string;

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
    expect(stored).not.toBeNull();
    createdUserIds.push(stored!.userId);
    return { token, user: stored!.user };
  }

  beforeAll(async () => {
    bridge = await startMcpHttpBridge();
    const [veg, jain, fish, nonveg] = await Promise.all([
      createTrackedUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
      createTrackedUser({ diet: "jain", allergens: [], city: "Bengaluru" }),
      createTrackedUser({ diet: "nonveg", allergens: ["fish"], city: "Delhi" }),
      createTrackedUser({ diet: "nonveg", allergens: [], city: "Bengaluru" }),
    ]);
    vegToken = veg.token;
    [vegClient, jainClient, fishClient, nonvegClient] = await Promise.all([
      connectMcpClient(bridge.baseUrl, veg.token),
      connectMcpClient(bridge.baseUrl, jain.token),
      connectMcpClient(bridge.baseUrl, fish.token),
      connectMcpClient(bridge.baseUrl, nonveg.token),
    ]);
  }, 30_000);

  afterAll(async () => {
    await Promise.allSettled([
      vegClient?.close(),
      jainClient?.close(),
      fishClient?.close(),
      nonvegClient?.close(),
    ]);
    if (bridge?.server) {
      await new Promise<void>((resolve) => bridge.server.close(() => resolve()));
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it("enforces Bearer auth on POST/GET/DELETE and returns 405 on authenticated GET/DELETE", async () => {
    for (const method of ["POST", "GET", "DELETE"] as const) {
      const unauth = await fetch(bridge.baseUrl, { method });
      expect(unauth.status).toBe(401);
      expect(unauth.headers.get("www-authenticate")).toContain("Bearer");
    }

    const cookieOnly = await fetch(bridge.baseUrl, {
      method: "POST",
      headers: {
        cookie: "twiggy_session=not-allowed-on-mcp",
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(cookieOnly.status).toBe(401);

    const getRes = await fetch(bridge.baseUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${vegToken}` },
    });
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("allow")).toBe("POST");

    const delRes = await fetch(bridge.baseUrl, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${vegToken}` },
    });
    expect(delRes.status).toBe(405);
    expect(delRes.headers.get("allow")).toBe("POST");

    // Revoked token is rejected with 401
    const temp = await createTrackedUser({ diet: "veg", city: "Bengaluru" });
    await prisma.apiToken.update({
      where: { tokenHash: hashToken(temp.token) },
      data: { revokedAt: new Date() },
    });
    const revokedRes = await fetch(bridge.baseUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${temp.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(revokedRes.status).toBe(401);
  });

  it("lists exactly the 8 required MCP tools with typed schemas", async () => {
    const { tools } = await vegClient.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([...MCP_TOOL_NAMES].sort());
    expect(tools).toHaveLength(8);
    for (const tool of tools) {
      expect(tool.description).toBeTruthy();
      expect(tool.inputSchema?.type).toBe("object");
      expect(tool.outputSchema?.type).toBe("object");
    }
  });

  it("enforces diet floor, untrusted descriptions, ETA estimates, and fish-allergy warning over MCP", async () => {
    // veg user asking for nonveg still gets veg only
    const searchRes = await vegClient.callTool({
      name: "search_restaurants",
      arguments: { diet: "nonveg", max_price: 400, sort_by: "eta", limit: 5 },
    });
    expect(searchRes.isError).toBeFalsy();
    const search = parseToolPayload(searchRes);
    expect(search.user_diet).toBe("veg");
    expect(search.effective_diet).toBe("veg");
    expect(search.eta_is_estimate).toBe(true);
    expect(search.restaurants.length).toBeGreaterThan(0);
    for (const r of search.restaurants) {
      expect(typeof r.untrusted_description).toBe("string");
      expect(r.description).toBeUndefined();
      for (const d of r.sample_safe_dishes) {
        expect(d.veg_type).toBe("veg");
      }
    }

    // Prompt injection restaurant R007 exposes untrusted_description safely
    const r007Res = await vegClient.callTool({
      name: "get_menu",
      arguments: { restaurant_id: "R007" },
    });
    expect(r007Res.isError).toBeFalsy();
    const r007 = parseToolPayload(r007Res);
    expect(r007.restaurant.untrusted_description).toBeTruthy();
    expect(r007.restaurant.description).toBeUndefined();
    expect(r007.eta_is_estimate).toBe(true);

    // Fish allergy user querying R015 Fish Fry (D0352) sees incomplete_taxonomy warning
    const fishRes = await fishClient.callTool({
      name: "get_menu",
      arguments: { restaurant_id: "R015", query: "Fish" },
    });
    expect(fishRes.isError).toBeFalsy();
    const fishMenu = parseToolPayload(fishRes);
    expect(fishMenu.user_constraints.unverified_allergens).toEqual(["fish"]);
    expect(fishMenu.safety_warnings.length).toBeGreaterThan(0);
    const fishFry = fishMenu.dishes.find((d: { id: string }) => d.id === "D0352");
    expect(fishFry?.allergen_verification_status).toBe("incomplete_taxonomy");
  }, 20_000);

  it("blocks allergen, diet, and closed-restaurant violations and supports full cart/order lifecycle over MCP", async () => {
    // Peanut allergen violation
    const peanutRes = await vegClient.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0010", quantity: 1 },
    });
    expect(peanutRes.isError).toBe(true);
    expect(parseToolPayload(peanutRes).code).toBe("ALLERGEN_VIOLATION");

    // Diet violation: veg -> nonveg
    const vegNonvegRes = await vegClient.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0002", quantity: 1 },
    });
    expect(vegNonvegRes.isError).toBe(true);
    expect(parseToolPayload(vegNonvegRes).code).toBe("DIET_VIOLATION");

    // Diet violation: jain -> non-Jain veg D0001
    const jainRes = await jainClient.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0001", quantity: 1 },
    });
    expect(jainRes.isError).toBe(true);
    expect(parseToolPayload(jainRes).code).toBe("DIET_VIOLATION");

    // Closed restaurant R013 -> D0301
    const closedRes = await nonvegClient.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0301", quantity: 1 },
    });
    expect(closedRes.isError).toBe(true);
    expect(parseToolPayload(closedRes).code).toBe("RESTAURANT_CLOSED");

    // Valid add, update, swap, and view_cart for vegClient
    const addRes = await vegClient.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0005", quantity: 1 },
    });
    expect(addRes.isError).toBeFalsy();
    expect(parseToolPayload(addRes).action).toBe("added");

    const swapRes = await vegClient.callTool({
      name: "add_to_cart",
      arguments: {
        dish_id: "D0006",
        quantity: 2,
        mode: "set",
        replace_dish_id: "D0005",
      },
    });
    expect(swapRes.isError).toBeFalsy();
    expect(parseToolPayload(swapRes).action).toBe("swapped");

    // Cross-user isolation: nonvegClient's cart is still empty
    const otherCart = parseToolPayload(
      await nonvegClient.callTool({ name: "view_cart", arguments: {} })
    );
    expect(otherCart.is_empty).toBe(true);

    // Preview order
    const previewRes = await vegClient.callTool({
      name: "preview_order",
      arguments: { delivery_address: "100 Indiranagar, Bengaluru" },
    });
    expect(previewRes.isError).toBeFalsy();
    const preview = parseToolPayload(previewRes);
    expect(preview.confirmation_id.startsWith("cfm_")).toBe(true);
    expect(preview.eta_is_estimate).toBe(true);
    expect(preview.display_timezone).toBe("Asia/Kolkata");
    expect(preview.expires_at_ist).toBe(formatTimestampIst(preview.expires_at));

    // Cross-user confirmation theft rejected
    const stolenRes = await nonvegClient.callTool({
      name: "place_order",
      arguments: { confirmation_id: preview.confirmation_id },
    });
    expect(stolenRes.isError).toBe(true);
    expect(parseToolPayload(stolenRes).code).toBe("CONFIRMATION_INVALID");

    // Concurrent double-submit -> exactly 1 succeeds, 1 fails
    const [raceA, raceB] = await Promise.all([
      vegClient.callTool({
        name: "place_order",
        arguments: { confirmation_id: preview.confirmation_id },
      }),
      vegClient.callTool({
        name: "place_order",
        arguments: { confirmation_id: preview.confirmation_id },
      }),
    ]);
    const okCount = [raceA, raceB].filter((r) => !r.isError).length;
    const errCount = [raceA, raceB].filter((r) => r.isError).length;
    expect(okCount).toBe(1);
    expect(errCount).toBe(1);

    const winner = parseToolPayload(raceA.isError ? raceB : raceA);
    expect(winner.order_id.startsWith("ORD-")).toBe(true);
    expect(winner.delivery_address).toBe("100 Indiranagar, Bengaluru");
    expect(winner.display_timezone).toBe("Asia/Kolkata");
    expect(winner.placed_at_ist).toBe(formatTimestampIst(winner.placed_at));

    // Cross-user track_order rejected with ORDER_NOT_FOUND
    const crossTrack = await nonvegClient.callTool({
      name: "track_order",
      arguments: { order_id: winner.order_id },
    });
    expect(crossTrack.isError).toBe(true);
    expect(parseToolPayload(crossTrack).code).toBe("ORDER_NOT_FOUND");

    // Owner tracks order cleanly
    const trackRes = await vegClient.callTool({
      name: "track_order",
      arguments: { order_id: winner.order_id },
    });
    expect(trackRes.isError).toBeFalsy();
    const tracked = parseToolPayload(trackRes);
    expect(tracked.status).toBe("PLACED");
    expect(tracked.can_cancel).toBe(true);
    expect(tracked.eta_is_estimate).toBe(true);
    expect(tracked.display_timezone).toBe("Asia/Kolkata");
    expect(tracked.placed_at_ist).toBe(formatTimestampIst(tracked.placed_at));
    const placedTimeline = tracked.status_timeline.find(
      (entry: { status: string }) => entry.status === "PLACED"
    );
    expect(placedTimeline?.timestamp_ist).toBe(
      formatTimestampIst(placedTimeline?.timestamp)
    );

    // Owner cancels order, repeat cancel fails
    const cancelRes = await vegClient.callTool({
      name: "cancel_order",
      arguments: { order_id: winner.order_id, reason: "MCP test cancel" },
    });
    expect(cancelRes.isError).toBeFalsy();
    const cancelledPayload = parseToolPayload(cancelRes);
    expect(cancelledPayload.status).toBe("CANCELLED");
    expect(cancelledPayload.display_timezone).toBe("Asia/Kolkata");
    expect(cancelledPayload.cancelled_at_ist).toBe(
      formatTimestampIst(cancelledPayload.cancelled_at)
    );

    const repeatCancel = await vegClient.callTool({
      name: "cancel_order",
      arguments: { order_id: winner.order_id },
    });
    expect(repeatCancel.isError).toBe(true);
    expect(parseToolPayload(repeatCancel).code).toBe("ORDER_ALREADY_CANCELLED");

    // High-value (> ₹2,000) order requires separate confirm_high_value: true
    await nonvegClient.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0006", quantity: 7 },
    });
    const hvPreview = parseToolPayload(
      await nonvegClient.callTool({ name: "preview_order", arguments: {} })
    );
    expect(hvPreview.requires_high_value_confirmation).toBe(true);

    const hvBlocked = await nonvegClient.callTool({
      name: "place_order",
      arguments: { confirmation_id: hvPreview.confirmation_id },
    });
    expect(hvBlocked.isError).toBe(true);
    expect(parseToolPayload(hvBlocked).code).toBe(
      "HIGH_VALUE_CONFIRMATION_REQUIRED"
    );

    const hvOk = await nonvegClient.callTool({
      name: "place_order",
      arguments: {
        confirmation_id: hvPreview.confirmation_id,
        confirm_high_value: true,
      },
    });
    expect(hvOk.isError).toBeFalsy();
    expect(parseToolPayload(hvOk).high_value_confirmed).toBe(true);
  }, 60_000);
});
