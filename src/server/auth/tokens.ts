import crypto from "node:crypto";
import { BEARER_TOKEN_PREFIX } from "@/lib/constants";

const RAW_TOKEN_BYTES = 32;

/**
 * Generates an opaque CSPRNG token and its SHA-256 hex digest.
 * Only the hash is ever persisted in PostgreSQL.
 */
export function generateOpaqueToken(prefix = ""): {
  rawToken: string;
  tokenHash: string;
} {
  const secret = crypto.randomBytes(RAW_TOKEN_BYTES).toString("base64url");
  const rawToken = `${prefix}${secret}`;
  return {
    rawToken,
    tokenHash: hashToken(rawToken),
  };
}

export function generateBearerToken(): {
  rawToken: string;
  tokenHash: string;
} {
  return generateOpaqueToken(BEARER_TOKEN_PREFIX);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(\S+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}
