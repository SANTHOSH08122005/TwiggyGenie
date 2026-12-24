import type { User } from "@prisma/client";
import { authenticateBearer } from "@/server/auth/context";

export interface McpRequestContext {
  userId: string;
  user: User;
  authMethod: "bearer";
}

/**
 * Authenticates an incoming /mcp request strictly using
 * `Authorization: Bearer <token>`. Cookie sessions are intentionally not
 * accepted on the remote MCP endpoint.
 */
export async function authenticateMcpRequest(
  request: Request
): Promise<McpRequestContext> {
  const auth = await authenticateBearer(request);
  return {
    userId: auth.userId,
    user: auth.user,
    authMethod: "bearer",
  };
}
