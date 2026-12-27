from __future__ import annotations

from fastapi import Depends, Header
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.errors import AppError
from app.models.entities import User
from app.services.commerce_service import get_user_by_token


def get_current_user(
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> User:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise AppError("MISSING_TOKEN", "Authorization bearer token required", 401)
    raw_token = authorization.split(" ", 1)[1].strip()
    if not raw_token:
        raise AppError("INVALID_TOKEN", "Empty bearer token", 401)
    user = get_user_by_token(db, raw_token)
    if user is None:
        raise AppError("INVALID_TOKEN", "Bearer token is invalid", 401)
    return user
