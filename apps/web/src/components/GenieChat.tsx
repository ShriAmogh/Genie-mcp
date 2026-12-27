"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  Flame,
  Loader2,
  Lock,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  User,
  UtensilsCrossed,
  Wrench,
  X,
} from "lucide-react";
import type {
  CartOut,
  OrderOut,
  OrderPreviewResponse,
  ToolTraceEntry,
  UserProfile,
} from "@/lib/api";

function renderInlineMarkdown(text: string): ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
      return (
        <strong key={i} className="font-semibold text-white">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
      return (
        <code
          key={i}
          className="rounded-md border border-orange-500/20 bg-orange-500/10 px-1.5 py-0.5 font-mono text-[11px] text-orange-200"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith("*") && tok.endsWith("*") && tok.length > 2) {
      return (
        <em key={i} className="italic text-zinc-300">
          {tok.slice(1, -1)}
        </em>
      );
    }
    return <Fragment key={i}>{tok}</Fragment>;
  });
}

function FormattedMessage({ content }: { content: string }) {
  const lines = content.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal space-y-1.5 pl-5">
          {items.map((item, idx) => (
            <li key={idx} className="pl-0.5 text-zinc-200">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^[-*]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc space-y-1.5 pl-5">
          {items.map((item, idx) => (
            <li key={idx} className="pl-0.5 text-zinc-200">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^#{1,3}\s+/.test(line)) {
      blocks.push(
        <p key={`h-${i}`} className="font-semibold text-white">
          {renderInlineMarkdown(line.replace(/^#{1,3}\s+/, ""))}
        </p>
      );
      i++;
      continue;
    }

    blocks.push(
      <p key={`p-${i}`} className="text-zinc-200">
        {renderInlineMarkdown(line)}
      </p>
    );
    i++;
  }

  return <div className="space-y-2">{blocks}</div>;
}

export interface ChatToolCall {
  runId: string;
  tool: string;
  label: string;
  args: Record<string, unknown>;
  status: "running" | "ok" | "error";
  summary?: string;
  errorCode?: string | null;
  latencyMs?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls: ChatToolCall[];
  error?: string | null;
}

const SAMPLE_PROMPTS = [
  {
    title: "Jain paneer under ₹500",
    text: "Find Jain-friendly restaurants in Bengaluru under ₹500 and show me paneer dishes",
    icon: Sparkles,
  },
  {
    title: "Spicy & peanut-free",
    text: "Order something spicy under ₹300, no peanuts",
    icon: Flame,
  },
  {
    title: "Test allergen safety",
    text: "I want prawn curry",
    icon: ShieldCheck,
  },
  {
    title: "Test ₹2,000+ gate",
    text: "Order 10 paneer biryanis for the office",
    icon: Lock,
  },
];

interface GenieChatProps {
  token: string | null;
  profile: UserProfile;
  agentOk: boolean | null;
  cart: CartOut;
  preview: OrderPreviewResponse | null;
  onCartUpdate: (cart: CartOut) => void;
  onPreviewUpdate: (preview: OrderPreviewResponse | null) => void;
  onOrderUpdate: (order: OrderOut) => void;
  onTrace: (entry: ToolTraceEntry) => void;
  onRemoveItem: (dishId: string) => void;
  onClearCart: () => void;
  onOpenPreview: () => void;
  onApprovePreview: (highValueConfirmed: boolean) => void;
  busy: boolean;
}

export function GenieChat({
  token,
  profile,
  agentOk,
  cart,
  preview,
  onCartUpdate,
  onPreviewUpdate,
  onOrderUpdate,
  onTrace,
  onRemoveItem,
  onClearCart,
  onOpenPreview,
  onApprovePreview,
  busy,
}: GenieChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming]);

  useEffect(() => {
    setHighValueChecked(false);
  }, [preview?.confirmation_id]);

  async function sendMessage(textOverride?: string) {
    const text = (textOverride ?? input).trim();
    if (!text || !token || streaming) return;

    setInput("");
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
      toolCalls: [],
    };
    const assistantId = `a-${Date.now() + 1}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      toolCalls: [],
    };

    const history = messages
      .filter((m) => m.content.trim().length > 0)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setStreaming(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          message: text,
          history,
          profile,
        }),
      });

      if (!res.ok || !res.body) {
        const errText = await res.text().catch(() => `HTTP ${res.status}`);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  error: `Agent request failed (${res.status}): ${errText}`,
                }
              : m
          )
        );
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const line = frame
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;

          let evt: Record<string, unknown>;
          try {
            evt = JSON.parse(line.slice(6));
          } catch {
            continue;
          }

          const type = String(evt.type || "");
          if (type === "tool_start") {
            const call: ChatToolCall = {
              runId: String(evt.run_id || ""),
              tool: String(evt.tool || ""),
              label: String(evt.label || evt.tool || "Calling tool"),
              args: (evt.args as Record<string, unknown>) || {},
              status: "running",
            };
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, toolCalls: [...m.toolCalls, call] }
                  : m
              )
            );
          } else if (type === "tool_end") {
            const runId = String(evt.run_id || "");
            const ok = Boolean(evt.ok);
            const latencyMs = Number(evt.latency_ms || 0);
            const summary = String(evt.summary || "");
            const errorCode = evt.error_code
              ? String(evt.error_code)
              : undefined;
            const toolName = String(evt.tool || "");

            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      toolCalls: m.toolCalls.map((tc) =>
                        tc.runId === runId
                          ? {
                              ...tc,
                              status: ok ? "ok" : "error",
                              summary,
                              errorCode,
                              latencyMs,
                            }
                          : tc
                      ),
                    }
                  : m
              )
            );

            onTrace({
              id: `${Date.now()}-${runId}`,
              timestamp: new Date().toLocaleTimeString(),
              tool: `mcp:${toolName}`,
              method: "MCP",
              path: "/mcp",
              status: ok ? 200 : 400,
              latencyMs,
              ok,
              summary,
              errorCode,
            });
          } else if (type === "token") {
            const delta = String(evt.text || "");
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: m.content + delta }
                  : m
              )
            );
          } else if (type === "cart_update" && evt.cart) {
            onCartUpdate(evt.cart as CartOut);
          } else if (type === "preview_update" && evt.preview) {
            onPreviewUpdate(evt.preview as OrderPreviewResponse);
          } else if (type === "order_update" && evt.order) {
            onOrderUpdate(evt.order as OrderOut);
          } else if (type === "error") {
            const msg = String(evt.message || "Agent error");
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, error: msg } : m
              )
            );
          }
        }
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                error:
                  err instanceof Error
                    ? err.message
                    : "Unable to reach agent service",
              }
            : m
        )
      );
    } finally {
      setStreaming(false);
    }
  }

  const itemCount = cart.items.reduce((acc, i) => acc + i.quantity, 0);

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Main Chat Panel */}
      <section className="glass-panel flex h-[calc(100vh-148px)] min-h-[540px] flex-col overflow-hidden lg:col-span-8">
        <div className="flex items-center justify-between border-b border-white/[0.07] bg-white/[0.02] px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500/25 to-amber-500/15 text-orange-300 ring-1 ring-orange-500/30">
              <UtensilsCrossed className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-white">
                Genie Chat
              </h2>
              <p className="text-[11px] text-zinc-400">
                Autonomous MCP tool calling • Server-enforced safety
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              agentOk === true
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : agentOk === false
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                  : "border-white/10 bg-white/5 text-zinc-400"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                agentOk === true
                  ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                  : agentOk === false
                    ? "bg-rose-400"
                    : "bg-zinc-500"
              }`}
            />
            {agentOk === true
              ? "Agent Ready"
              : agentOk === false
                ? "Agent Offline"
                : "Connecting"}
          </span>
        </div>

        {/* Messages or Welcome Hero */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {messages.length === 0 ? (
            <div className="animate-rise-in flex h-full flex-col items-center justify-center py-6 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-[0_0_40px_rgba(249,115,22,0.35)]">
                <Sparkles className="h-7 w-7" />
              </div>
              <h3 className="text-xl font-bold tracking-tight text-white">
                What are you craving in {profile.city}?
              </h3>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
                Tell Genie what you want in plain English. It searches
                restaurants, filters menus for your{" "}
                <span className="font-medium capitalize text-zinc-200">
                  {profile.diet}
                </span>{" "}
                profile, updates your cart, and asks before placing any order.
              </p>

              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                {["Dietary Safe", "12 MCP Tools", "Snapshot Checkout"].map(
                  (tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-0.5 text-[10px] font-medium text-zinc-400"
                    >
                      {tag}
                    </span>
                  )
                )}
              </div>

              <div className="mt-6 grid w-full max-w-xl gap-2.5 sm:grid-cols-2">
                {SAMPLE_PROMPTS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.title}
                      onClick={() => sendMessage(item.text)}
                      disabled={!token || streaming}
                      className="group flex flex-col items-start rounded-xl border border-white/[0.08] bg-white/[0.03] p-3.5 text-left transition hover:border-orange-500/40 hover:bg-orange-500/[0.06] disabled:opacity-40"
                    >
                      <div className="flex w-full items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                          <Icon className="h-3.5 w-3.5 text-orange-400" />
                          {item.title}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-zinc-600 transition group-hover:translate-x-0.5 group-hover:text-orange-400" />
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-zinc-400">
                        {item.text}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`animate-rise-in flex gap-3 ${
                  msg.role === "user" ? "justify-end" : "justify-start"
                }`}
              >
                {msg.role === "assistant" && (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500/20 to-amber-500/10 text-orange-300 ring-1 ring-orange-500/30">
                    <Bot className="h-4 w-4" />
                  </div>
                )}

                <div className="max-w-[82%] space-y-2">
                  {/* Inline MCP tool-call trace pills */}
                  {msg.toolCalls.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      {msg.toolCalls.map((tc) => (
                        <div
                          key={tc.runId}
                          className={`inline-flex flex-wrap items-center gap-2 rounded-xl border px-3 py-1.5 text-[11px] transition ${
                            tc.status === "running"
                              ? "border-sky-500/35 bg-sky-500/10 text-sky-200"
                              : tc.status === "ok"
                                ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-200"
                                : "border-rose-500/35 bg-rose-500/10 text-rose-200"
                          }`}
                        >
                          {tc.status === "running" ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : tc.status === "ok" ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : (
                            <ShieldAlert className="h-3 w-3" />
                          )}
                          <span className="inline-flex items-center gap-1 font-medium">
                            <Wrench className="h-2.5 w-2.5 opacity-60" />
                            {tc.label}
                            {tc.status === "running" ? "…" : ""}
                          </span>
                          <span className="rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px] opacity-80">
                            {tc.tool}
                          </span>
                          {tc.summary && (
                            <span className="text-[11px] opacity-85">
                              {tc.summary}
                            </span>
                          )}
                          {tc.errorCode && (
                            <span className="rounded bg-rose-500/25 px-1.5 py-0.5 font-mono text-[9px] font-semibold">
                              {tc.errorCode}
                            </span>
                          )}
                          {tc.latencyMs !== undefined && (
                            <span className="ml-auto font-mono text-[10px] opacity-55">
                              {tc.latencyMs}ms
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {msg.content && (
                    <div
                      className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                        msg.role === "user"
                          ? "whitespace-pre-wrap bg-gradient-to-br from-orange-500 to-orange-600 font-medium text-white shadow-[0_4px_20px_rgba(249,115,22,0.28)]"
                          : "border border-white/[0.08] bg-zinc-950/70 text-zinc-200"
                      }`}
                    >
                      {msg.role === "assistant" ? (
                        <FormattedMessage content={msg.content} />
                      ) : (
                        msg.content
                      )}
                    </div>
                  )}

                  {msg.role === "assistant" &&
                    !msg.content &&
                    !msg.error &&
                    streaming &&
                    msg.toolCalls.length === 0 && (
                      <div className="inline-flex items-center gap-2 rounded-2xl border border-white/[0.08] bg-zinc-950/70 px-3.5 py-2.5 text-xs text-zinc-400">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-400" />
                        Thinking…
                      </div>
                    )}

                  {msg.error && (
                    <div className="rounded-xl border border-rose-500/35 bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-200">
                      {msg.error}
                    </div>
                  )}
                </div>

                {msg.role === "user" && (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-zinc-800 text-zinc-200">
                    <User className="h-4 w-4" />
                  </div>
                )}
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="border-t border-white/[0.07] bg-white/[0.02] p-3.5"
        >
          <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-zinc-950/80 p-1.5 transition focus-within:border-orange-500/60 focus-within:ring-2 focus-within:ring-orange-500/20">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                token
                  ? "Ask Genie to find dishes, edit your cart, or place an order…"
                  : "Connecting session…"
              }
              disabled={!token || streaming}
              className="flex-1 bg-transparent px-3 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!token || streaming || !input.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-amber-500 px-4 py-2 text-xs font-semibold text-white shadow-[0_2px_12px_rgba(249,115,22,0.35)] transition hover:brightness-110 disabled:opacity-35 disabled:shadow-none"
            >
              {streaming ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              Send
            </button>
          </div>
        </form>
      </section>

      {/* Live Cart & Checkout Preview Sidebar */}
      <aside className="space-y-4 lg:col-span-4">
        <div className="glass-panel p-5">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-orange-500/15 text-orange-300">
                <ShoppingBag className="h-3.5 w-3.5" />
              </span>
              Live Cart
              {itemCount > 0 && (
                <span className="rounded-full bg-orange-500/20 px-2 py-0.5 text-[10px] font-bold text-orange-300">
                  {itemCount}
                </span>
              )}
            </h3>
            {cart.items.length > 0 && (
              <button
                onClick={onClearCart}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-zinc-400 transition hover:bg-rose-500/10 hover:text-rose-300"
              >
                <Trash2 className="h-3 w-3" /> Clear
              </button>
            )}
          </div>

          {cart.restaurant_name && (
            <p className="mt-2 text-xs text-zinc-400">
              Ordering from{" "}
              <span className="font-medium text-zinc-100">
                {cart.restaurant_name}
              </span>
            </p>
          )}

          {cart.items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl border border-dashed border-white/10 bg-white/[0.02] text-zinc-500">
                <ShoppingBag className="h-4 w-4" />
              </div>
              <p className="text-xs font-medium text-zinc-300">
                Your cart is empty
              </p>
              <p className="mt-0.5 text-[11px] text-zinc-500">
                Items added via Genie Chat sync here live.
              </p>
            </div>
          ) : (
            <>
              <ul className="mt-3.5 space-y-2.5 border-y border-white/[0.07] py-3.5">
                {cart.items.map((item) => (
                  <li
                    key={item.dish_id}
                    className="flex items-start justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-zinc-100">
                        <span className="mr-1 font-mono text-orange-300">
                          {item.quantity}×
                        </span>
                        {item.dish_name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-zinc-500">
                        ₹{item.unit_price_inr} each
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-semibold text-zinc-100">
                        ₹{item.line_total_inr}
                      </span>
                      <button
                        onClick={() => onRemoveItem(item.dish_id)}
                        className="rounded p-0.5 text-zinc-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                        title="Remove item"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="mt-3.5 space-y-1.5 text-xs text-zinc-400">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="text-zinc-200">₹{cart.subtotal_inr}</span>
                </div>
                <div className="flex justify-between">
                  <span>Delivery fee</span>
                  <span className="text-zinc-200">
                    ₹{cart.delivery_fee_inr}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Tax (5%)</span>
                  <span className="text-zinc-200">₹{cart.tax_inr}</span>
                </div>
                <div className="flex items-center justify-between border-t border-white/[0.07] pt-2.5 text-sm font-bold text-white">
                  <span>Total</span>
                  <span>₹{cart.total_inr}</span>
                </div>
                {cart.eta_minutes !== null && (
                  <div className="pt-1.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                      <Clock className="h-3 w-3" /> ETA ~{cart.eta_minutes} min
                    </span>
                  </div>
                )}
              </div>

              {cart.requires_high_value_confirm && !preview && (
                <div className="mt-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                  Total exceeds ₹2,000 — fresh explicit confirmation required at
                  checkout.
                </div>
              )}

              {!preview && (
                <button
                  onClick={onOpenPreview}
                  disabled={busy}
                  className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-4 py-2.5 text-xs font-bold text-white shadow-[0_4px_18px_rgba(249,115,22,0.3)] transition hover:brightness-110 disabled:opacity-50"
                >
                  <Lock className="h-3.5 w-3.5" />
                  Preview Order
                </button>
              )}
            </>
          )}
        </div>

        {/* Checkout Preview & Explicit Confirmation Card */}
        {preview && (
          <div className="animate-rise-in rounded-2xl border border-amber-500/40 bg-gradient-to-b from-amber-500/[0.08] to-zinc-900/90 p-5 shadow-[0_8px_32px_rgba(0,0,0,0.4)] backdrop-blur-xl">
            <h4 className="flex items-center gap-2 text-sm font-bold text-amber-300">
              <Lock className="h-4 w-4" />
              Confirm Order Preview
            </h4>
            <p className="mt-1 text-xs text-zinc-400">
              Single-use confirmation bound to this exact cart snapshot.
            </p>
            <div className="mt-3 rounded-xl border border-white/[0.08] bg-zinc-950/80 p-3 font-mono text-[10px] text-zinc-300">
              <p className="truncate">
                <span className="text-zinc-500">id:</span>{" "}
                {preview.confirmation_id}
              </p>
              <p className="mt-1">
                <span className="text-zinc-500">total:</span>{" "}
                <span className="font-semibold text-white">
                  ₹{preview.cart.total_inr}
                </span>
              </p>
              <p className="mt-1">
                <span className="text-zinc-500">expires:</span>{" "}
                {new Date(preview.expires_at).toLocaleTimeString()}
              </p>
            </div>

            {preview.requires_high_value_confirm && (
              <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-[11px] text-amber-200">
                <input
                  type="checkbox"
                  checked={highValueChecked}
                  onChange={(e) => setHighValueChecked(e.target.checked)}
                  className="mt-0.5 accent-amber-500"
                />
                <span>
                  Fresh confirmation: I approve placing this order over ₹
                  {preview.high_value_threshold_inr}.
                </span>
              </label>
            )}

            <div className="mt-4 flex gap-2">
              <button
                onClick={() => onPreviewUpdate(null)}
                className="flex-1 rounded-xl border border-white/10 py-2 text-xs font-semibold text-zinc-300 transition hover:bg-white/5"
              >
                Dismiss
              </button>
              <button
                onClick={() => onApprovePreview(highValueChecked)}
                disabled={
                  busy ||
                  (preview.requires_high_value_confirm && !highValueChecked)
                }
                className="flex-1 rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white shadow-[0_4px_14px_rgba(16,185,129,0.3)] transition hover:bg-emerald-500 disabled:opacity-40 disabled:shadow-none"
              >
                Approve & Place
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
