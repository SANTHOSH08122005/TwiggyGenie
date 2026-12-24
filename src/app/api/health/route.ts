import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/server/db";
import { extractSafeError } from "@/server/logging";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId =
    request.headers.get("x-request-id")?.trim() || crypto.randomUUID();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({ status: "ok", db: "ok" });
  } catch (err) {
    console.error("[api/health:db_failure]", {
      requestId,
      ...extractSafeError(err),
    });
    return NextResponse.json(
      { status: "degraded", db: "error", request_id: requestId },
      { status: 503, headers: { "X-Request-Id": requestId } }
    );
  }
}
