---
name: fastapi-backend
description: Use for FastAPI routes, Pydantic schemas, SQLAlchemy models, authentication, services, repositories and backend tests.
---
# FastAPI Backend

Use thin routers and separate `api/`, `schemas/`, `models/`, `services/`, `repositories/` and `core/` modules. Routes validate, resolve dependencies, call a service and return typed schemas.

Use SQLAlchemy with explicit transaction boundaries and migrations. Enforce ownership in database queries. Add indexes and constraints for important invariants. Validate enums, lengths and numeric ranges. Paginate catalogue queries.

`POST /api/eval/token` creates a fresh evaluation user from the supplied profile (diet, allergens, city, budget) and returns a bearer token. Every protected request derives the user from that token; a request-body `user_id` is never identity. Do not log raw tokens.

Return stable error codes and appropriate HTTP statuses. Test service rules independently, then API auth, validation, user isolation, failures and concurrent mutations. Use dependency overrides for tests.
