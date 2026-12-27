"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Bot,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  Send,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Trash2,
  User,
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
          className="rounded bg-slate-800 px-1 py-0.5 font-mono text-xs text-orange-200"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith("*") && tok.endsWith("*") && tok.length > 2) {
      return (
        <em key={i} className="italic text-slate-300">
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

    // Numbered list
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal space-y-1 pl-5">
          {items.map((item, idx) => (
            <li key={idx} className="pl-0.5">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Bulleted list
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^[-*]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc space-y-1 pl-5">
          {items.map((item, idx) => (
            <li key={idx} className="pl-0.5">
              {renderInlineMarkdown(item)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Headings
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
      <p key={`p-${i}`}>{renderInlineMarkdown(line)}</p>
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
  "Find Jain-friendly restaurants in Bengaluru under ₹500 and show me paneer dishes",
  "Order something spicy under ₹300, no peanuts",
  "I want prawn curry",
  "Order 10 paneer biryanis for the office",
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
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "Hi! I'm Twiggy Genie. Tell me what you'd like to eat — I'll automatically search restaurants, check eligible menus against your diet & allergen profile, build your cart, and ask for your explicit approval before placing any order.",
      toolCalls: [],
    },
  ]);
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
      .filter((m) => m.id !== "welcome" && m.content.trim().length > 0)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setStreaming(true);

    try {
      const res = await fetch("/api/agent/api/chat", {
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

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Main Chat Panel */}
      <section className="flex h-[74vh] flex-col rounded-2xl border border-slate-800 bg-slate-900/60 lg:col-span-8">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-orange-400" />
            <div>
              <h2 className="text-sm font-bold">Genie Chat</h2>
              <p className="text-[11px] text-slate-400">
                LangGraph + Gemini auto-selects MCP tools • backend enforces
                safety
              </p>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
              agentOk === true
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : agentOk === false
                  ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                  : "border-slate-700 bg-slate-950 text-slate-400"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                agentOk === true
                  ? "bg-emerald-400"
                  : agentOk === false
                    ? "bg-rose-400"
                    : "bg-slate-500"
              }`}
            />
            {agentOk === true
              ? "Agent Ready"
              : agentOk === false
                ? "Agent Offline"
                : "Checking"}
          </span>
        </div>

        {/* Messages */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex gap-3 ${
                msg.role === "user" ? "justify-end" : "justify-start"
              }`}
            >
              {msg.role === "assistant" && (
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-orange-500/15 text-orange-300 ring-1 ring-orange-500/30">
                  <Bot className="h-4 w-4" />
                </div>
              )}

              <div
                className={`max-w-[82%] space-y-2 ${
                  msg.role === "user" ? "items-end" : "items-start"
                }`}
              >
                {/* Inline automatic tool-call indicators */}
                {msg.toolCalls.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    {msg.toolCalls.map((tc) => (
                      <div
                        key={tc.runId}
                        className={`inline-flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                          tc.status === "running"
                            ? "border-sky-500/40 bg-sky-500/10 text-sky-200"
                            : tc.status === "ok"
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                              : "border-rose-500/40 bg-rose-500/10 text-rose-200"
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
                          <Wrench className="h-2.5 w-2.5 opacity-70" />
                          {tc.label}
                          {tc.status === "running" ? "…" : ""}
                        </span>
                        <span className="font-mono text-[10px] opacity-70">
                          {tc.tool}
                        </span>
                        {tc.summary && (
                          <span className="text-[10px] opacity-90">
                            • {tc.summary}
                          </span>
                        )}
                        {tc.errorCode && (
                          <span className="rounded bg-rose-500/20 px-1 py-0.5 font-mono text-[9px]">
                            {tc.errorCode}
                          </span>
                        )}
                        {tc.latencyMs !== undefined && (
                          <span className="text-[10px] opacity-60">
                            {tc.latencyMs}ms
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {msg.content && (
                  <div
                    className={`rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                      msg.role === "user"
                        ? "whitespace-pre-wrap bg-orange-500 text-white"
                        : "border border-slate-800 bg-slate-950/80 text-slate-200"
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
                    <div className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 text-xs text-slate-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-400" />
                      Thinking…
                    </div>
                  )}

                {msg.error && (
                  <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
                    {msg.error}
                  </div>
                )}
              </div>

              {msg.role === "user" && (
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-slate-300">
                  <User className="h-4 w-4" />
                </div>
              )}
            </div>
          ))}
          <div ref={bottomRef} />
        </div>

        {/* Sample Prompts */}
        {messages.length <= 1 && (
          <div className="flex flex-wrap gap-1.5 border-t border-slate-800/70 px-4 pt-2.5">
            {SAMPLE_PROMPTS.map((p) => (
              <button
                key={p}
                onClick={() => sendMessage(p)}
                disabled={!token || streaming}
                className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-orange-500/60 hover:text-orange-200 disabled:opacity-40"
              >
                {p}
              </button>
            ))}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="flex gap-2 border-t border-slate-800 p-3"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              token
                ? "Ask Twiggy Genie to find food, edit your cart, or place an order…"
                : "Connecting session…"
            }
            disabled={!token || streaming}
            className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm focus:border-orange-500 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!token || streaming || !input.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2.5 text-xs font-bold text-white hover:bg-orange-400 disabled:opacity-40"
          >
            {streaming ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            Send
          </button>
        </form>
      </section>

      {/* Live Cart & Checkout Preview Sidebar */}
      <aside className="space-y-4 lg:col-span-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-bold">
              <ShoppingBag className="h-4 w-4 text-orange-400" />
              Live Cart
            </h3>
            {cart.items.length > 0 && (
              <button
                onClick={onClearCart}
                className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-300"
              >
                <Trash2 className="h-3 w-3" /> Clear
              </button>
            )}
          </div>

          {cart.restaurant_name && (
            <p className="mt-1 text-xs text-slate-400">
              From{" "}
              <span className="font-medium text-slate-200">
                {cart.restaurant_name}
              </span>
            </p>
          )}

          {cart.items.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              Ask Genie to add dishes — your cart updates automatically here.
            </p>
          ) : (
            <>
              <ul className="mt-3 space-y-2 border-y border-slate-800 py-3">
                {cart.items.map((item) => (
                  <li
                    key={item.dish_id}
                    className="flex items-start justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-medium text-slate-200">
                        {item.quantity}× {item.dish_name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        ₹{item.unit_price_inr} each
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-200">
                        ₹{item.line_total_inr}
                      </span>
                      <button
                        onClick={() => onRemoveItem(item.dish_id)}
                        className="text-slate-500 hover:text-rose-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="mt-3 space-y-1.5 text-xs text-slate-400">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>₹{cart.subtotal_inr}</span>
                </div>
                <div className="flex justify-between">
                  <span>Delivery fee</span>
                  <span>₹{cart.delivery_fee_inr}</span>
                </div>
                <div className="flex justify-between">
                  <span>Tax (5%)</span>
                  <span>₹{cart.tax_inr}</span>
                </div>
                <div className="flex justify-between border-t border-slate-800 pt-2 text-sm font-bold text-slate-100">
                  <span>Total</span>
                  <span>₹{cart.total_inr}</span>
                </div>
                {cart.eta_minutes !== null && (
                  <div className="flex items-center gap-1 pt-1 text-[11px] text-emerald-300">
                    <Clock className="h-3 w-3" /> Estimated ETA:{" "}
                    {cart.eta_minutes} min
                  </div>
                )}
              </div>

              {!preview && (
                <button
                  onClick={onOpenPreview}
                  disabled={busy}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-4 py-2 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50"
                >
                  <Lock className="h-3.5 w-3.5" />
                  Preview Order
                </button>
              )}
            </>
          )}
        </div>

        {/* Inline Checkout Preview & Explicit Confirmation Card */}
        {preview && (
          <div className="rounded-2xl border border-amber-500/40 bg-slate-900/90 p-4 shadow-lg">
            <h4 className="flex items-center gap-1.5 text-sm font-bold text-amber-300">
              <Lock className="h-4 w-4" />
              Checkout Confirmation Required
            </h4>
            <p className="mt-1 text-xs text-slate-400">
              Single-use confirmation bound to this exact cart snapshot.
            </p>
            <div className="mt-2.5 rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-[10px] text-slate-300">
              <p className="truncate">
                <span className="text-slate-500">id:</span>{" "}
                {preview.confirmation_id}
              </p>
              <p className="mt-0.5">
                <span className="text-slate-500">total:</span> ₹
                {preview.cart.total_inr}
              </p>
              <p className="mt-0.5">
                <span className="text-slate-500">expires:</span>{" "}
                {new Date(preview.expires_at).toLocaleTimeString()}
              </p>
            </div>

            {preview.requires_high_value_confirm && (
              <label className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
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

            <div className="mt-3 flex gap-2">
              <button
                onClick={() => onPreviewUpdate(null)}
                className="flex-1 rounded-lg border border-slate-700 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
              >
                Dismiss
              </button>
              <button
                onClick={() => onApprovePreview(highValueChecked)}
                disabled={
                  busy ||
                  (preview.requires_high_value_confirm && !highValueChecked)
                }
                className="flex-1 rounded-lg bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-40"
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
