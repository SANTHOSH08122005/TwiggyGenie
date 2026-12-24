import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { convertToModelMessages, type UIMessage } from "ai";
import { z } from "zod";
import { mintApiToken } from "@/server/auth/bearer";
import { authenticateRequest } from "@/server/auth/context";
import {
  consumeRateLimit,
  createRateLimitError,
  hashRateLimitKey,
} from "@/server/auth/rate-limit";
import { extractBearerToken } from "@/server/auth/tokens";
import { prisma } from "@/server/db";
import { DomainError } from "@/server/domain/errors";
import { getEnv } from "@/server/env";
import { handleRouteError, parseJsonBody } from "@/server/http";
import {
  appendConversationMessage,
  createUserConversation,
  deriveConversationTitle,
  extractTextFromUiMessage,
  getUserConversation,
} from "@/server/agent/conversations";
import {
  extractSafeProviderError,
  formatUserFacingAgentError,
  runGenieAgentStream,
} from "@/server/agent/run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const chatMessageSchema = z
  .object({
    id: z.string().max(120).optional(),
    role: z.enum(["system", "user", "assistant", "tool"]),
    parts: z.array(z.unknown()).max(40).optional(),
    content: z.unknown().optional(),
  })
  .passthrough();

const chatRequestSchema = z.object({
  conversationId: z.string().min(1).max(120).optional(),
  messages: z
    .array(chatMessageSchema)
    .min(1, "At least one message is required")
    .max(80),
});

export async function POST(request: Request) {
  const requestId =
    request.headers.get("x-request-id")?.trim() || crypto.randomUUID();
  let ephemeralTokenId: string | null = null;
  const cleanupEphemeralToken = async () => {
    if (!ephemeralTokenId) return;
    const id = ephemeralTokenId;
    ephemeralTokenId = null;
    await prisma.apiToken.deleteMany({ where: { id } }).catch(() => {});
  };

  try {
    const auth = await authenticateRequest(request);
    const { CHAT_RATE_LIMIT_PER_MIN } = getEnv();
    const rate = await consumeRateLimit({
      key: hashRateLimitKey("chat-user", auth.userId),
      limit: CHAT_RATE_LIMIT_PER_MIN,
      windowMs: 60_000,
    });
    if (!rate.allowed) {
      throw createRateLimitError(
        rate,
        "Too many chat messages sent. Please wait a moment and try again."
      );
    }

    const body = await parseJsonBody(request);
    const input = chatRequestSchema.parse(body);

    const uiMessages = input.messages as UIMessage[];
    const lastUserMessage = [...uiMessages]
      .reverse()
      .find((m) => m.role === "user");
    const lastUserText = lastUserMessage
      ? extractTextFromUiMessage(lastUserMessage)
      : "";

    if (!lastUserText) {
      throw new DomainError(
        "EMPTY_MESSAGE",
        "Please enter a message for Genie.",
        400
      );
    }

    // Create or verify strictly user-scoped conversation
    let conversationId = input.conversationId;
    let shouldUpdateTitle = false;
    if (conversationId) {
      const existing = await getUserConversation(auth.userId, conversationId);
      shouldUpdateTitle = existing.messages.length === 0;
    } else {
      const created = await createUserConversation(
        auth.userId,
        deriveConversationTitle(lastUserText)
      );
      conversationId = created.id;
    }

    // Persist user message before invoking model
    await appendConversationMessage({
      conversationId,
      role: "user",
      content: { text: lastUserText },
      ...(shouldUpdateTitle
        ? { updateTitle: deriveConversationTitle(lastUserText) }
        : {}),
    });

    // Server-side MCP bearer token: reuse caller's Bearer token (e.g. eval harness)
    // or mint a short-lived ephemeral token for cookie-authenticated web users.
    // Never exposed to the browser.
    let bearerToken =
      auth.authMethod === "bearer"
        ? extractBearerToken(request.headers.get("authorization"))
        : null;

    if (!bearerToken) {
      const minted = await mintApiToken({
        userId: auth.userId,
        label: "agent-session",
        expiresInHours: 1,
      });
      ephemeralTokenId = minted.id;
      bearerToken = minted.rawToken;
    }

    const mcpUrl =
      process.env.MCP_INTERNAL_URL?.trim() ||
      new URL("/mcp", request.url).toString();

    const modelMessages = await convertToModelMessages(uiMessages);

    const activeConversationId = conversationId;
    const agent = await runGenieAgentStream({
      user: auth.user,
      bearerToken,
      mcpUrl,
      messages: modelMessages,
      requestId,
      conversationId: activeConversationId,
      onComplete: async ({ text, toolLogs }) => {
        if (text.trim() || toolLogs.length > 0) {
          await appendConversationMessage({
            conversationId: activeConversationId,
            role: "assistant",
            content: {
              text,
              tool_calls: toolLogs.map((log) => ({
                toolName: log.toolName,
                input: log.input,
                outputSummary: log.outputSummary,
                isError: log.isError,
                durationMs: log.durationMs,
              })),
            } as unknown as Prisma.InputJsonValue,
          }).catch(() => {});
        }
      },
      onCleanup: cleanupEphemeralToken,
    });

    return agent.stream.toUIMessageStreamResponse({
      headers: {
        "X-Conversation-Id": activeConversationId,
        "X-Request-Id": requestId,
        "X-RateLimit-Limit": String(rate.limit),
        "X-RateLimit-Remaining": String(rate.remaining),
        "X-RateLimit-Reset": String(Math.ceil(rate.resetAt / 1000)),
        "Cache-Control": "no-store",
      },
      onError: (err) => {
        void cleanupEphemeralToken();
        console.error("[api/chat:stream_error]", {
          requestId,
          conversationId: activeConversationId,
          modelId: agent.modelId,
          ...extractSafeProviderError(err),
        });
        if (err instanceof DomainError) return err.message;
        return formatUserFacingAgentError(err, requestId, {
          mutatingToolsCompleted: agent.hasMutatingToolCall(),
        });
      },
    });
  } catch (err) {
    await cleanupEphemeralToken();
    console.error("[api/chat:request_error]", {
      requestId,
      ...extractSafeProviderError(err),
    });
    return handleRouteError(err, { requestId });
  }
}
