"""Thin HTTP client delegating all business rules to commerce-api."""

from __future__ import annotations

import contextvars
import os
from typing import Any

import httpx

_fallback_commerce_url: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "fallback_commerce_url", default=None
)


def set_fallback_commerce_url(url: str | None) -> contextvars.Token[str | None]:
    return _fallback_commerce_url.set(url)


def reset_fallback_commerce_url(token: contextvars.Token[str | None]) -> None:
    _fallback_commerce_url.reset(token)


async def request_commerce(
    method: str,
    path: str,
    bearer_token: str,
    *,
    params: dict[str, Any] | None = None,
    json_body: dict[str, Any] | None = None,
) -> dict[str, Any]:
    base_url = (
        os.getenv("COMMERCE_API_URL", "").strip()
        or _fallback_commerce_url.get()
        or "http://localhost:8000"
    ).rstrip("/")
    headers = {"Authorization": f"Bearer {bearer_token}"}
    async with httpx.AsyncClient(base_url=base_url, timeout=15.0) as client:
        resp = await client.request(method, path, headers=headers, params=params, json=json_body)
    try:
        data = resp.json()
    except Exception:
        data = {"error": {"code": "COMMERCE_ERROR", "message": resp.text}}
    if resp.status_code >= 400:
        return {"ok": False, "status_code": resp.status_code, **data}
    return {"ok": True, "data": data}
