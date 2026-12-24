import type { User } from "@prisma/client";
import { DomainError } from "@/server/domain/errors";
import { extractBearerToken } from "@/server/auth/tokens";
import { verifyBearerToken } from "@/server/auth/bearer";
import {
  getSessionTokenFromRequest,
  verifySessionToken,
} from "@/server/auth/session";

export interface AuthContext {
  userId: string;
  user: User;
  authMethod: "bearer" | "session";
}

export async function authenticateBearer(
  request: Request
): Promise<AuthContext> {
  const raw = extractBearerToken(request.headers.get("authorization"));
  if (!raw) {
    throw new DomainError(
      "UNAUTHORIZED",
      "Missing or malformed Authorization: Bearer token.",
      401
    );
  }

  const tokenRecord = await verifyBearerToken(raw);
  if (!tokenRecord) {
    throw new DomainError(
      "UNAUTHORIZED",
      "Invalid, expired, or revoked bearer token.",
      401
    );
  }

  return {
    userId: tokenRecord.userId,
    user: tokenRecord.user,
    authMethod: "bearer",
  };
}

export async function authenticateRequest(
  request: Request
): Promise<AuthContext> {
  const bearerHeader = request.headers.get("authorization");
  if (bearerHeader) {
    return authenticateBearer(request);
  }

  const sessionToken = await getSessionTokenFromRequest(request);
  if (!sessionToken) {
    throw new DomainError("UNAUTHORIZED", "Authentication required.", 401);
  }

  const session = await verifySessionToken(sessionToken);
  if (!session) {
    throw new DomainError(
      "UNAUTHORIZED",
      "Invalid or expired session.",
      401
    );
  }

  return {
    userId: session.userId,
    user: session.user,
    authMethod: "session",
  };
}
