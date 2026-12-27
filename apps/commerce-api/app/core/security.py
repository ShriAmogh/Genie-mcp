from __future__ import annotations

import hashlib
import secrets


def generate_bearer_token() -> str:
    """Generate a high-entropy opaque bearer token (never log raw tokens)."""
    return f"tg_{secrets.token_urlsafe(32)}"


def hash_token(token: str) -> str:
    """Store only SHA-256 hash of bearer tokens in the database."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def generate_confirmation_id() -> str:
    return f"cfm_{secrets.token_urlsafe(24)}"


def generate_order_id() -> str:
    return f"ORD-{secrets.token_hex(6).upper()}"
