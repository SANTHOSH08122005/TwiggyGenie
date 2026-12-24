import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextResponse } from "next/server";
import { handleRouteError } from "@/server/http";
import { authenticateMcpRequest } from "@/server/mcp/context";
import { createTwiggyMcpServer } from "@/server/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function methodNotAllowedResponse() {
  return NextResponse.json(
    {
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed. Use POST /mcp (stateless Streamable HTTP).",
      },
      id: null,
    },
    {
      status: 405,
      headers: { Allow: "POST" },
    }
  );
}

export async function POST(request: Request): Promise<Response> {
  let ctx;
  try {
    ctx = await authenticateMcpRequest(request);
  } catch (err) {
    return handleRouteError(err);
  }

  const server = createTwiggyMcpServer(ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch (err) {
    return handleRouteError(err);
  } finally {
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

export async function GET(request: Request): Promise<Response> {
  try {
    await authenticateMcpRequest(request);
  } catch (err) {
    return handleRouteError(err);
  }
  return methodNotAllowedResponse();
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    await authenticateMcpRequest(request);
  } catch (err) {
    return handleRouteError(err);
  }
  return methodNotAllowedResponse();
}
