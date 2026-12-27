"""FastAPI SSE server exposing the LangGraph Twiggy Genie agent."""

from __future__ import annotations

import json
import os
from collections.abc import AsyncGenerator
from typing import Any

from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from agent.graph import run_agent_stream

app = FastAPI(title="Twiggy Genie Agent API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatTurn(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    history: list[ChatTurn] = Field(default_factory=list)
    profile: dict[str, Any] | None = None


@app.get("/health")
@app.get("/api/chat/health")
def health() -> dict[str, str]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    configured = bool(api_key and api_key != "your_gemini_api_key_here")
    return {
        "status": "ok",
        "service": "agent-api",
        "model": os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
        "gemini_configured": str(configured).lower(),
    }


def _sse(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


@app.post("/api/chat")
async def chat_stream(
    payload: ChatRequest,
    authorization: str | None = Header(default=None),
) -> StreamingResponse:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Authorization bearer token required")
    raw_token = authorization.split(" ", 1)[1].strip()
    if not raw_token:
        raise HTTPException(status_code=401, detail="Empty bearer token")

    async def event_gen() -> AsyncGenerator[str, None]:
        try:
            async for event in run_agent_stream(
                bearer_token=raw_token,
                user_message=payload.message,
                history=[t.model_dump() for t in payload.history],
                profile_hint=payload.profile,
            ):
                yield _sse(event)
        except BaseException as exc:
            if isinstance(exc, BaseExceptionGroup):
                detail = "; ".join(f"{type(e).__name__}: {e}" for e in exc.exceptions)
            else:
                detail = str(exc)
            yield _sse(
                {
                    "type": "error",
                    "code": "AGENT_ERROR",
                    "message": detail,
                }
            )

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
