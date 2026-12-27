"""LangGraph agent orchestrating authenticated MCP tools via Gemini.

The LLM selects tools and interprets user intent. All dietary/allergen
eligibility, pricing, ETA, confirmation binding, and order state transitions
are enforced authoritatively by commerce-api behind mcp-server.
"""

from __future__ import annotations

import json
import os
import time
from collections.abc import AsyncGenerator
from typing import Any

from langchain_core.messages import (
    AIMessage,
    BaseMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)
from langchain_core.tools import StructuredTool
from langchain_google_genai import ChatGoogleGenerativeAI
from langgraph.graph import END, StateGraph
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client
from pydantic import BaseModel, Field, create_model

from agent.state import AgentState, SYSTEM_PROMPT

def _get_mcp_server_url(fallback_url: str | None = None) -> str:
    raw = os.getenv("MCP_SERVER_URL", "").strip() or (fallback_url or "http://localhost:8001/mcp")
    url = raw.rstrip("/")
    return url if url.endswith("/mcp") else f"{url}/mcp"


GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")

TOOL_LABELS: dict[str, str] = {
    "search_restaurants": "Searching restaurants",
    "get_menu": "Fetching menu",
    "add_to_cart": "Adding to cart",
    "update_cart_item": "Updating cart quantity",
    "remove_from_cart": "Removing from cart",
    "clear_cart": "Clearing cart",
    "view_cart": "Checking cart",
    "preview_order": "Previewing order",
    "place_order": "Placing order",
    "list_orders": "Listing orders",
    "track_order": "Tracking order",
    "cancel_order": "Cancelling order",
}

_TYPE_MAP: dict[str, Any] = {
    "string": str,
    "integer": int,
    "number": float,
    "boolean": bool,
    "array": list,
    "object": dict,
}


def _json_schema_to_pydantic(name: str, schema: dict[str, Any]) -> type[BaseModel]:
    props = schema.get("properties") or {}
    required = set(schema.get("required") or [])
    fields: dict[str, Any] = {}

    for field_name, spec in props.items():
        raw_type = spec.get("type")
        if isinstance(raw_type, list):
            non_null = [t for t in raw_type if t != "null"]
            py_type = _TYPE_MAP.get(non_null[0], Any) if non_null else Any
            is_optional = "null" in raw_type or field_name not in required
        else:
            py_type = _TYPE_MAP.get(raw_type, Any)
            is_optional = field_name not in required

        desc = spec.get("description", "")
        if is_optional:
            default = spec.get("default", None)
            fields[field_name] = (py_type | None, Field(default=default, description=desc))
        else:
            fields[field_name] = (py_type, Field(..., description=desc))

    return create_model(f"{name}_Args", **fields)


def _extract_mcp_result(call_result: Any) -> dict[str, Any]:
    """Normalize an MCP CallToolResult into a concise JSON-serializable dict."""
    if getattr(call_result, "structuredContent", None):
        return dict(call_result.structuredContent)
    texts: list[str] = []
    for block in getattr(call_result, "content", []) or []:
        if hasattr(block, "text") and isinstance(block.text, str):
            texts.append(block.text)
    raw = "\n".join(texts).strip()
    if not raw:
        return {"ok": not bool(getattr(call_result, "isError", False))}
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            return parsed
        return {"ok": True, "data": parsed}
    except json.JSONDecodeError:
        return {
            "ok": not bool(getattr(call_result, "isError", False)),
            "text": raw,
        }


def _summarize_tool_result(tool_name: str, result: dict[str, Any]) -> tuple[bool, str, str | None]:
    if result.get("ok") is False:
        err = result.get("error") or {}
        code = err.get("code") if isinstance(err, dict) else "TOOL_ERROR"
        msg = err.get("message") if isinstance(err, dict) else str(result.get("text", "Tool call failed"))
        return False, msg, code
    data = result.get("data")
    if tool_name == "search_restaurants" and isinstance(data, dict):
        items = data.get("items") or []
        return True, f"Found {data.get('total', len(items))} restaurants (showing {len(items)})", None
    if tool_name == "get_menu" and isinstance(data, dict):
        dishes = data.get("dishes") or []
        rname = (data.get("restaurant") or {}).get("name", "")
        return True, f"Loaded {len(dishes)} dishes from {rname}".strip(), None
    if tool_name in ("add_to_cart", "update_cart_item", "remove_from_cart", "clear_cart", "view_cart") and isinstance(data, dict):
        items = data.get("items") or []
        total = data.get("total_inr", 0)
        return True, f"Cart: {len(items)} item(s), ₹{total}", None
    if tool_name == "preview_order" and isinstance(data, dict):
        cid = data.get("confirmation_id", "")
        total = (data.get("cart") or {}).get("total_inr", 0)
        return True, f"Preview ready (₹{total}, id={cid[:10]}…)", None
    if tool_name == "place_order" and isinstance(data, dict):
        return True, f"Order {data.get('id', '')} status: {data.get('status', '')}", None
    if tool_name == "list_orders" and isinstance(data, list):
        return True, f"Found {len(data)} order(s)", None
    if tool_name == "track_order" and isinstance(data, dict):
        return True, f"Order {data.get('id', '')}: {data.get('status', '')}", None
    if tool_name == "cancel_order" and isinstance(data, dict):
        return True, f"Order {data.get('id', '')}: {data.get('status', '')}", None
    return True, "Completed", None


def _build_message_history(history: list[dict[str, Any]], user_message: str) -> list[BaseMessage]:
    msgs: list[BaseMessage] = [SystemMessage(content=SYSTEM_PROMPT)]
    for turn in history[-16:]:
        role = turn.get("role")
        content = str(turn.get("content") or "")
        if not content:
            continue
        if role == "user":
            msgs.append(HumanMessage(content=content))
        elif role == "assistant":
            msgs.append(AIMessage(content=content))
    msgs.append(HumanMessage(content=user_message))
    return msgs


def _build_langgraph(llm_with_tools: Any, tools_by_name: dict[str, StructuredTool]):
    async def agent_node(state: AgentState) -> dict[str, Any]:
        response = await llm_with_tools.ainvoke(state["messages"])
        return {"messages": [response]}

    async def tool_node(state: AgentState) -> dict[str, Any]:
        last = state["messages"][-1]
        outputs: list[ToolMessage] = []
        for tc in getattr(last, "tool_calls", []) or []:
            name = tc["name"]
            args = tc.get("args") or {}
            tool = tools_by_name.get(name)
            if tool is None:
                payload = {"ok": False, "error": {"code": "UNKNOWN_TOOL", "message": f"Unknown tool: {name}"}}
            else:
                payload = await tool.ainvoke(args)
            outputs.append(
                ToolMessage(
                    content=json.dumps(payload, ensure_ascii=False),
                    name=name,
                    tool_call_id=tc["id"],
                )
            )
        return {"messages": outputs}

    def should_continue(state: AgentState) -> str:
        last = state["messages"][-1]
        if getattr(last, "tool_calls", None):
            return "tools"
        return END

    graph = StateGraph(AgentState)
    graph.add_node("agent", agent_node)
    graph.add_node("tools", tool_node)
    graph.set_entry_point("agent")
    graph.add_conditional_edges("agent", should_continue, {"tools": "tools", END: END})
    graph.add_edge("tools", "agent")
    return graph.compile()


def _extract_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and item.get("type") == "text":
                parts.append(str(item.get("text", "")))
        return "".join(parts)
    return str(content or "")


async def run_agent_stream(
    *,
    bearer_token: str,
    user_message: str,
    history: list[dict[str, Any]] | None = None,
    profile_hint: dict[str, Any] | None = None,
    fallback_mcp_url: str | None = None,
) -> AsyncGenerator[dict[str, Any], None]:
    """Run one multi-step LangGraph turn against authenticated MCP tools, yielding UI events."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "your_gemini_api_key_here":
        yield {
            "type": "error",
            "code": "MISSING_GEMINI_API_KEY",
            "message": "GEMINI_API_KEY is not configured in .env. Set a valid Gemini API key and restart agent-api.",
        }
        return

    headers = {"Authorization": f"Bearer {bearer_token}"}
    mcp_url = _get_mcp_server_url(fallback_mcp_url)
    async with streamablehttp_client(mcp_url, headers=headers) as (read, write, _):
        async with ClientSession(read, write) as session:
            await session.initialize()
            mcp_tools_resp = await session.list_tools()

            tools_by_name: dict[str, StructuredTool] = {}
            for t in mcp_tools_resp.tools:
                args_model = _json_schema_to_pydantic(t.name, t.inputSchema or {})

                def _make_caller(tool_name: str):
                    async def _call(**kwargs: Any) -> dict[str, Any]:
                        clean = {k: v for k, v in kwargs.items() if v is not None}
                        res = await session.call_tool(tool_name, clean)
                        return _extract_mcp_result(res)

                    return _call

                tools_by_name[t.name] = StructuredTool.from_function(
                    coroutine=_make_caller(t.name),
                    name=t.name,
                    description=t.description or "",
                    args_schema=args_model,
                )

            llm = ChatGoogleGenerativeAI(
                model=GEMINI_MODEL,
                google_api_key=api_key,
                temperature=0.1,
            )
            llm_with_tools = llm.bind_tools(list(tools_by_name.values()))
            compiled = _build_langgraph(llm_with_tools, tools_by_name)

            messages = _build_message_history(history or [], user_message)
            if profile_hint:
                messages.insert(
                    1,
                    SystemMessage(
                        content=(
                            "Authenticated user profile context (enforced server-side by commerce-api): "
                            f"diet={profile_hint.get('diet')}, "
                            f"allergens={profile_hint.get('allergens')}, "
                            f"city={profile_hint.get('city')}, "
                            f"budget={profile_hint.get('budget')}."
                        )
                    ),
                )

            final_text = ""
            started_at: dict[str, float] = {}

            async for event in compiled.astream_events(
                {"messages": messages},
                version="v2",
                config={"recursion_limit": 20},
            ):
                kind = event.get("event")
                name = event.get("name", "")
                data = event.get("data") or {}

                if kind == "on_tool_start" and name in tools_by_name:
                    run_id = str(event.get("run_id", name))
                    started_at[run_id] = time.perf_counter()
                    tool_input = data.get("input") or {}
                    yield {
                        "type": "tool_start",
                        "run_id": run_id,
                        "tool": name,
                        "label": TOOL_LABELS.get(name, f"Calling {name}"),
                        "args": tool_input,
                    }

                elif kind == "on_tool_end" and name in tools_by_name:
                    run_id = str(event.get("run_id", name))
                    latency_ms = int((time.perf_counter() - started_at.pop(run_id, time.perf_counter())) * 1000)
                    raw_out = data.get("output")
                    result = raw_out if isinstance(raw_out, dict) else {"ok": True, "data": raw_out}
                    ok, summary, error_code = _summarize_tool_result(name, result)
                    yield {
                        "type": "tool_end",
                        "run_id": run_id,
                        "tool": name,
                        "label": TOOL_LABELS.get(name, name),
                        "ok": ok,
                        "latency_ms": latency_ms,
                        "summary": summary,
                        "error_code": error_code,
                    }

                    if ok and isinstance(result.get("data"), dict):
                        payload = result["data"]
                        if name in ("add_to_cart", "update_cart_item", "remove_from_cart", "clear_cart", "view_cart"):
                            yield {"type": "cart_update", "cart": payload}
                        elif name == "preview_order":
                            yield {"type": "preview_update", "preview": payload}
                            if isinstance(payload.get("cart"), dict):
                                yield {"type": "cart_update", "cart": payload["cart"]}
                        elif name == "place_order":
                            yield {"type": "order_update", "order": payload}
                        elif name in ("track_order", "cancel_order"):
                            yield {"type": "order_update", "order": payload}

                elif kind == "on_chat_model_stream":
                    chunk = data.get("chunk")
                    if chunk is None or getattr(chunk, "tool_call_chunks", None):
                        continue
                    delta = _extract_text(getattr(chunk, "content", ""))
                    if delta:
                        final_text += delta
                        yield {"type": "token", "text": delta}

            yield {"type": "done", "message": final_text}
