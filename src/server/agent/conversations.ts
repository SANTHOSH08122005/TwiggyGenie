import type { Prisma } from "@prisma/client";
import type { ModelMessage, UIMessage } from "ai";
import { prisma } from "@/server/db";
import { DomainError } from "@/server/domain/errors";

export function deriveConversationTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New Genie chat";
  return cleaned.length > 60 ? `${cleaned.slice(0, 57)}…` : cleaned;
}

export async function listUserConversations(userId: string) {
  const rows = await prisma.conversation.findMany({
    where: { userId },
    orderBy: [{ updatedAt: "desc" }],
    take: 30,
    select: {
      id: true,
      title: true,
      createdAt: true,
      updatedAt: true,
      _count: { select: { messages: true } },
    },
  });

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    message_count: row._count.messages,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  }));
}

export async function createUserConversation(userId: string, title = "New Genie chat") {
  const created = await prisma.conversation.create({
    data: { userId, title },
    select: { id: true, title: true, createdAt: true, updatedAt: true },
  });
  return {
    id: created.id,
    title: created.title,
    created_at: created.createdAt.toISOString(),
    updated_at: created.updatedAt.toISOString(),
  };
}

export async function getUserConversation(userId: string, conversationId: string) {
  const convo = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    include: {
      messages: {
        orderBy: [{ createdAt: "asc" }],
      },
    },
  });

  if (!convo) {
    throw new DomainError(
      "CONVERSATION_NOT_FOUND",
      "Conversation not found.",
      404
    );
  }

  return {
    id: convo.id,
    title: convo.title,
    created_at: convo.createdAt.toISOString(),
    updated_at: convo.updatedAt.toISOString(),
    messages: convo.messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      created_at: m.createdAt.toISOString(),
    })),
  };
}

export async function deleteUserConversation(userId: string, conversationId: string) {
  const deleted = await prisma.conversation.deleteMany({
    where: { id: conversationId, userId },
  });
  if (deleted.count === 0) {
    throw new DomainError(
      "CONVERSATION_NOT_FOUND",
      "Conversation not found.",
      404
    );
  }
  return { deleted: true };
}

export async function appendConversationMessage(params: {
  conversationId: string;
  role: "user" | "assistant" | "tool";
  content: Prisma.InputJsonValue;
  updateTitle?: string;
}) {
  const message = await prisma.message.create({
    data: {
      conversationId: params.conversationId,
      role: params.role,
      content: params.content,
    },
  });

  await prisma.conversation.update({
    where: { id: params.conversationId },
    data: {
      updatedAt: new Date(),
      ...(params.updateTitle ? { title: params.updateTitle } : {}),
    },
  });

  return message;
}

export function extractTextFromUiMessage(message: UIMessage): string {
  if (!Array.isArray(message.parts)) return "";
  return message.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text)
    .join("\n")
    .trim();
}

export async function loadRecentConversationModelMessages(
  userId: string,
  conversationId: string,
  limit = 20
): Promise<ModelMessage[]> {
  const convo = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    include: {
      messages: {
        orderBy: [{ createdAt: "desc" }],
        take: limit,
      },
    },
  });

  if (!convo) {
    throw new DomainError(
      "CONVERSATION_NOT_FOUND",
      "Conversation not found.",
      404
    );
  }

  return convo.messages
    .reverse()
    .map((m): ModelMessage | null => {
      const payload = m.content as { text?: string } | null;
      const text = typeof payload?.text === "string" ? payload.text : "";
      if (!text) return null;
      if (m.role === "user") return { role: "user", content: text };
      if (m.role === "assistant") return { role: "assistant", content: text };
      return null;
    })
    .filter((m): m is ModelMessage => m !== null);
}
