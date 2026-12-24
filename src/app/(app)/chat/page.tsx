"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import {
  AlertCircle,
  CheckCircle2,
  History,
  Loader2,
  MessageSquarePlus,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { CartPanel } from "@/components/cart/CartPanel";
import { ToolTraceCard } from "@/components/chat/ToolTraceCard";
import {
  formatDietLabel,
  type ClientCartSnapshot,
  type ClientConversationSummary,
  type ClientUserProfile,
} from "@/lib/client-types";

const CART_MUTATING_TOOLS = new Set([
  "add_to_cart",
  "preview_order",
  "place_order",
]);

function renderSafeFormattedText(text: string) {
  const lines = text.split("\n");
  return lines.map((line, i) => {
    const segments = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return (
      <span key={i} className="block min-h-[0.4rem]">
        {segments.map((seg, j) => {
          if (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4) {
            return (
              <strong key={j} className="font-bold text-[#141413]">
                {seg.slice(2, -2)}
              </strong>
            );
          }
          if (seg.startsWith("`") && seg.endsWith("`") && seg.length > 2) {
            return (
              <code
                key={j}
                className="rounded bg-[#F2EEE7] px-1.5 py-0.5 font-mono text-[12px] text-[#141413]"
              >
                {seg.slice(1, -1)}
              </code>
            );
          }
          return <span key={j}>{seg}</span>;
        })}
      </span>
    );
  });
}

function getToolPartInfo(part: Record<string, unknown>) {
  const type = String(part.type ?? "");
  const isDynamic = type === "dynamic-tool";
  const isNamedTool = type.startsWith("tool-");
  if (!isDynamic && !isNamedTool) return null;

  const toolName =
    typeof part.toolName === "string"
      ? part.toolName
      : isNamedTool
        ? type.slice("tool-".length)
        : "tool";

  const rawState = String(part.state ?? "");
  const state: "running" | "success" | "error" =
    rawState === "output-error"
      ? "error"
      : rawState === "output-available"
        ? "success"
        : "running";

  return {
    toolName,
    state,
    input: part.input ?? part.args,
    output: part.output ?? part.result,
    errorText: typeof part.errorText === "string" ? part.errorText : undefined,
  };
}

export default function ChatPage() {
  const router = useRouter();
  const [user, setUser] = useState<ClientUserProfile | null>(null);
  const [cart, setCart] = useState<ClientCartSnapshot | null>(null);
  const [cartLoading, setCartLoading] = useState(true);
  const [conversations, setConversations] = useState<ClientConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const activeConvoRef = useRef<string | null>(null);
  activeConvoRef.current = activeConversationId;

  const [inputValue, setInputValue] = useState("");
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [placedOrderId, setPlacedOrderId] = useState<string | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [customChatError, setCustomChatError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const seenToolOutputsRef = useRef<Set<string>>(new Set());

  const refreshCart = useCallback(async () => {
    try {
      const res = await fetch("/api/cart");
      if (res.ok) {
        setCart((await res.json()) as ClientCartSnapshot);
      }
    } finally {
      setCartLoading(false);
    }
  }, []);

  const refreshConversations = useCallback(async () => {
    const res = await fetch("/api/conversations");
    if (res.ok) {
      const data = await res.json();
      setConversations((data.conversations ?? []) as ClientConversationSummary[]);
    }
  }, []);

  useEffect(() => {
    Promise.all([fetch("/api/profile"), fetch("/api/cart"), fetch("/api/conversations")])
      .then(async ([profileRes, cartRes, convRes]) => {
        if (profileRes.status === 401) {
          router.replace("/login");
          return;
        }
        if (profileRes.ok) {
          const pData = await profileRes.json();
          setUser(pData.user as ClientUserProfile);
        } else {
          setInitError("Could not load your profile.");
        }
        if (cartRes.ok) {
          setCart((await cartRes.json()) as ClientCartSnapshot);
        }
        if (convRes.ok) {
          const cData = await convRes.json();
          setConversations((cData.conversations ?? []) as ClientConversationSummary[]);
        }
      })
      .catch(() => setInitError("Network error while loading Twiggy Genie."))
      .finally(() => setCartLoading(false));
  }, [router]);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        body: () =>
          activeConvoRef.current
            ? { conversationId: activeConvoRef.current }
            : {},
        fetch: async (url, init) => {
          const res = await fetch(url, init);
          const headerId = res.headers.get("x-conversation-id");
          if (headerId && headerId !== activeConvoRef.current) {
            activeConvoRef.current = headerId;
            setActiveConversationId(headerId);
          }
          if (!res.ok) {
            try {
              const errData = await res.clone().json();
              if (errData?.error?.message) {
                setCustomChatError(errData.error.message);
              }
            } catch {
              // fallback handled by useChat error
            }
          }
          return res;
        },
      }),
    []
  );

  const { messages, setMessages, sendMessage, status, error, stop, clearError } =
    useChat({
      transport,
      onFinish: () => {
        void refreshCart();
        void refreshConversations();
      },
    });

  const isBusy = status === "submitted" || status === "streaming";

  // Automatically sync live cart panel whenever a mutating MCP tool completes
  useEffect(() => {
    let shouldRefresh = false;
    for (const msg of messages) {
      if (!Array.isArray(msg.parts)) continue;
      for (const [idx, rawPart] of msg.parts.entries()) {
        const part = rawPart as unknown as Record<string, unknown>;
        const info = getToolPartInfo(part);
        if (!info || info.state !== "success") continue;
        if (!CART_MUTATING_TOOLS.has(info.toolName)) continue;
        const key = `${msg.id}-${idx}-${String(part.toolCallId ?? info.toolName)}`;
        if (!seenToolOutputsRef.current.has(key)) {
          seenToolOutputsRef.current.add(key);
          shouldRefresh = true;
        }
      }
    }
    if (shouldRefresh) {
      void refreshCart();
    }
  }, [messages, refreshCart]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isBusy]);

  async function handleSendPrompt(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isBusy) return;
    setCustomChatError(null);
    clearError();
    setPlacedOrderId(null);
    setInputValue("");
    await sendMessage({ text: trimmed });
  }

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    await handleSendPrompt(inputValue);
  }

  function handleNewChat() {
    setActiveConversationId(null);
    activeConvoRef.current = null;
    setMessages([]);
    setCustomChatError(null);
    clearError();
    seenToolOutputsRef.current.clear();
    setMobileHistoryOpen(false);
  }

  async function handleSelectConversation(id: string) {
    setCustomChatError(null);
    clearError();
    setMobileHistoryOpen(false);
    const res = await fetch(`/api/conversations/${id}`);
    if (!res.ok) return;
    const data = await res.json();
    const loaded = (data.conversation?.messages ?? []) as Array<{
      id: string;
      role: string;
      content: {
        text?: string;
        tool_calls?: Array<{
          toolName: string;
          input?: unknown;
          outputSummary?: string;
          isError?: boolean;
          durationMs?: number;
        }>;
      };
    }>;

    const hydrated: UIMessage[] = loaded.map((m) => {
      const parts: Array<Record<string, unknown>> = [];
      if (Array.isArray(m.content?.tool_calls)) {
        for (const tc of m.content.tool_calls) {
          parts.push({
            type: "dynamic-tool",
            toolName: tc.toolName,
            state: tc.isError ? "output-error" : "output-available",
            input: tc.input,
            output: { summary: tc.outputSummary, is_error: tc.isError },
          });
        }
      }
      if (m.content?.text) {
        parts.push({ type: "text", text: m.content.text });
      }
      return {
        id: m.id,
        role: m.role === "user" ? "user" : "assistant",
        parts: parts as UIMessage["parts"],
      };
    });

    setActiveConversationId(id);
    activeConvoRef.current = id;
    setMessages(hydrated);
  }

  async function handleDeleteConversation(id: string) {
    await fetch(`/api/conversations/${id}`, { method: "DELETE" });
    if (activeConversationId === id) {
      handleNewChat();
    }
    await refreshConversations();
  }

  const suggestedPrompts = useMemo(() => {
    const city = user?.city ?? "my city";
    const diet = user ? formatDietLabel(user.diet).toLowerCase() : "safe";
    const budget = user?.default_budget ? ` under ₹${user.default_budget}` : " under ₹400";
    return [
      `Find top-rated ${diet} restaurants in ${city}${budget}`,
      `Show me something mild and quick (under 30 min est.)`,
      `What's on the menu at the best South Indian place nearby?`,
      `Track my latest order`,
    ];
  }, [user]);

  const cartItemCount =
    cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;

  const displayedError =
    customChatError ??
    (error ? error.message || "Something went wrong. Please try again." : null);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#FAF8F5]">
      <AppHeader
        user={user}
        cartCount={cartItemCount}
        onOpenCart={() => setMobileCartOpen(true)}
      />

      <div className="relative mx-auto flex min-h-0 w-full max-w-[1600px] flex-1">
        {/* Desktop left conversation sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-[#E7E3DC] bg-white/80 lg:flex">
          <div className="p-3.5">
            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#141413] px-3.5 py-2.5 text-sm font-semibold text-white transition hover:bg-stone-800"
            >
              <MessageSquarePlus className="h-4 w-4" />
              New chat
            </button>
          </div>
          <div className="px-3.5 pb-2 text-[11px] font-bold uppercase tracking-wider text-stone-400">
            Recent chats
          </div>
          <div className="nice-scroll flex-1 overflow-y-auto px-2.5 pb-4">
            {conversations.length === 0 ? (
              <p className="px-2 py-4 text-xs text-stone-400">
                Your conversations will appear here.
              </p>
            ) : (
              <ul className="space-y-1">
                {conversations.map((c) => {
                  const active = c.id === activeConversationId;
                  return (
                    <li
                      key={c.id}
                      className={`group flex items-center justify-between gap-1 rounded-xl px-2.5 py-2 text-xs transition ${
                        active
                          ? "bg-orange-50 font-semibold text-orange-800"
                          : "text-[#57534E] hover:bg-[#F2EEE7] hover:text-[#141413]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectConversation(c.id)}
                        className="min-w-0 flex-1 truncate text-left"
                      >
                        {c.title}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteConversation(c.id)}
                        className="rounded p-1 text-stone-400 opacity-0 transition hover:text-red-600 group-hover:opacity-100"
                        aria-label="Delete conversation"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* Center Genie streaming chat */}
        <main className="flex min-w-0 flex-1 flex-col">
          {/* Mobile chat toolbar */}
          <div className="flex items-center justify-between border-b border-[#E7E3DC] bg-white px-4 py-2 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileHistoryOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#57534E] hover:bg-[#F2EEE7]"
            >
              <History className="h-4 w-4" />
              Chats
            </button>
            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] px-2.5 py-1.5 text-xs font-semibold text-white"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              New chat
            </button>
          </div>

          {/* Order placed banner */}
          {placedOrderId && (
            <div className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 sm:mx-6">
              <span className="inline-flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Order <code className="font-mono font-bold">{placedOrderId}</code>{" "}
                placed successfully!
              </span>
              <Link
                href="/orders"
                className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
              >
                Track live →
              </Link>
            </div>
          )}

          {/* Unverified allergen notice */}
          {user && user.unverified_allergens.length > 0 && (
            <div className="mx-4 mt-3 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 sm:mx-6">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                <strong>Safety note:</strong> {user.unverified_allergens.join(", ")}{" "}
                is not tracked in our restaurant dataset allergen list. Always
                verify ingredients directly with the restaurant.
              </span>
            </div>
          )}

          {initError && (
            <div className="mx-4 mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 sm:mx-6">
              {initError}
            </div>
          )}

          {/* Message stream */}
          <div className="nice-scroll flex-1 overflow-y-auto px-4 py-6 sm:px-6">
            <div className="mx-auto max-w-3xl space-y-5">
              {messages.length === 0 ? (
                <div className="flex flex-col items-center py-8 text-center sm:py-12">
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-orange-600 text-white shadow-lg shadow-orange-600/25">
                    <Sparkles className="h-7 w-7" />
                  </span>
                  <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-[#141413] sm:text-3xl">
                    {user?.name
                      ? `What are you craving, ${user.name.split(" ")[0]}?`
                      : "What are you craving today?"}
                  </h1>
                  <p className="mt-2 max-w-lg text-sm leading-relaxed text-[#57534E]">
                    Ask naturally to search restaurants, filter by spice or budget,
                    swap items, preview totals, and place or track orders. Every
                    search respects your{" "}
                    <strong className="text-[#141413]">
                      {user ? formatDietLabel(user.diet) : "saved"}
                    </strong>{" "}
                    diet and allergen settings.
                  </p>

                  <div className="mt-7 grid w-full max-w-2xl gap-2.5 sm:grid-cols-2">
                    {suggestedPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => handleSendPrompt(prompt)}
                        className="rounded-2xl border border-[#E7E3DC] bg-white px-4 py-3.5 text-left text-sm font-medium text-[#141413] shadow-sm transition hover:-translate-y-0.5 hover:border-orange-300 hover:bg-orange-50/40"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((message) => {
                  const isUser = message.role === "user";
                  const parts = (message.parts ?? []) as unknown as Array<
                    Record<string, unknown>
                  >;

                  return (
                    <div
                      key={message.id}
                      className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[92%] space-y-2.5 sm:max-w-[85%] ${
                          isUser ? "items-end" : "items-start"
                        }`}
                      >
                        {!isUser && (
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-orange-600 text-white">
                              <Sparkles className="h-3.5 w-3.5" />
                            </span>
                            <span className="text-xs font-bold text-[#141413]">
                              Genie
                            </span>
                          </div>
                        )}

                        {parts.map((part, idx) => {
                          const toolInfo = getToolPartInfo(part);
                          if (toolInfo) {
                            return (
                              <ToolTraceCard
                                key={`${message.id}-tool-${idx}`}
                                toolName={toolInfo.toolName}
                                state={toolInfo.state}
                                input={toolInfo.input}
                                output={
                                  toolInfo.errorText
                                    ? { code: "ERROR", message: toolInfo.errorText, is_error: true }
                                    : toolInfo.output
                                }
                              />
                            );
                          }

                          if (part.type === "text" && typeof part.text === "string" && part.text.trim()) {
                            return (
                              <div
                                key={`${message.id}-text-${idx}`}
                                className={`rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-sm ${
                                  isUser
                                    ? "rounded-br-md bg-[#141413] text-white"
                                    : "rounded-bl-md border border-[#E7E3DC] bg-white text-[#141413]"
                                }`}
                              >
                                {isUser
                                  ? part.text
                                  : renderSafeFormattedText(part.text)}
                              </div>
                            );
                          }
                          return null;
                        })}
                      </div>
                    </div>
                  );
                })
              )}

              {isBusy && (
                <div className="flex items-center gap-2 text-xs font-medium text-[#57534E]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-600" />
                  Genie is thinking…
                </div>
              )}

              {displayedError && (
                <div className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <div className="flex-1">
                    <p className="font-semibold">Unable to complete request</p>
                    <p className="mt-0.5 text-xs">{displayedError}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomChatError(null);
                      clearError();
                    }}
                    className="rounded p-1 hover:bg-red-100"
                    aria-label="Dismiss error"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              <div ref={endRef} />
            </div>
          </div>

          {/* Input composer */}
          <div className="border-t border-[#E7E3DC] bg-white px-4 py-3.5 sm:px-6">
            <form
              onSubmit={handleFormSubmit}
              className="mx-auto flex max-w-3xl items-end gap-2.5"
            >
              <textarea
                rows={1}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendPrompt(inputValue);
                  }
                }}
                placeholder="Ask Genie for dinner ideas, menu checks, cart swaps, or order status…"
                className="max-h-32 min-h-[46px] flex-1 resize-none rounded-2xl border border-[#E7E3DC] bg-[#FAF8F5] px-4 py-3 text-sm text-[#141413] outline-none transition placeholder:text-stone-400 focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/15"
              />
              {isBusy ? (
                <button
                  type="button"
                  onClick={() => void stop()}
                  className="inline-flex h-[46px] shrink-0 items-center justify-center rounded-2xl bg-[#141413] px-4 text-sm font-bold text-white transition hover:bg-stone-800"
                  aria-label="Stop response"
                >
                  <Square className="h-4 w-4 fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!inputValue.trim()}
                  className="inline-flex h-[46px] shrink-0 items-center justify-center gap-1.5 rounded-2xl bg-orange-600 px-5 text-sm font-bold text-white shadow-sm shadow-orange-600/20 transition hover:bg-orange-500 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Send className="h-4 w-4" />
                  <span className="hidden sm:inline">Send</span>
                </button>
              )}
            </form>
            <p className="mx-auto mt-1.5 max-w-3xl text-center text-[11px] text-stone-400">
              Genie always asks before placing orders. Delivery fees &amp; ETAs are
              estimates, not guaranteed.
            </p>
          </div>
        </main>

        {/* Persistent desktop live cart panel */}
        <div className="hidden w-[340px] shrink-0 border-l border-[#E7E3DC] xl:block">
          <CartPanel
            cart={cart}
            loading={cartLoading}
            onCartChanged={refreshCart}
            onOrderPlaced={(id) => setPlacedOrderId(id)}
          />
        </div>

        {/* Mobile cart drawer */}
        {mobileCartOpen && (
          <div className="fixed inset-0 z-40 flex justify-end bg-[#141413]/45 backdrop-blur-sm xl:hidden">
            <div className="h-full w-full max-w-sm shadow-2xl">
              <CartPanel
                cart={cart}
                loading={cartLoading}
                onCartChanged={refreshCart}
                onOrderPlaced={(id) => {
                  setPlacedOrderId(id);
                  setMobileCartOpen(false);
                }}
                onCloseMobile={() => setMobileCartOpen(false)}
              />
            </div>
          </div>
        )}

        {/* Mobile conversations drawer */}
        {mobileHistoryOpen && (
          <div className="fixed inset-0 z-40 flex bg-[#141413]/45 backdrop-blur-sm lg:hidden">
            <div className="flex h-full w-72 flex-col bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-[#E7E3DC] px-4 py-3.5">
                <span className="text-sm font-bold text-[#141413]">Chats</span>
                <button
                  type="button"
                  onClick={() => setMobileHistoryOpen(false)}
                  className="rounded-lg p-1 text-stone-400 hover:bg-[#F2EEE7]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="nice-scroll flex-1 overflow-y-auto p-3">
                {conversations.length === 0 ? (
                  <p className="p-2 text-xs text-stone-400">No saved chats yet.</p>
                ) : (
                  <ul className="space-y-1">
                    {conversations.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => handleSelectConversation(c.id)}
                          className="w-full truncate rounded-xl px-3 py-2 text-left text-xs font-medium text-[#57534E] hover:bg-[#F2EEE7] hover:text-[#141413]"
                        >
                          {c.title}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
