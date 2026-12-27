# Twiggy Genie

Safe food-ordering assistant built with:
- **`apps/commerce-api`** — FastAPI + SQLAlchemy (PostgreSQL) authoritative commerce engine
- **`apps/mcp-server`** — Authenticated Python MCP server (Streamable HTTP at `/mcp`)
- **`packages/agent`** — LangGraph agent using Gemini tool calling over MCP
- **`apps/web`** — Next.js / TypeScript / Tailwind presentation UI
- **`evals`** — End-to-end evaluation harness over `twiggy_genie_v1/intents.json`

## Quick Start

1. **Start PostgreSQL** (or use SQLite locally for rapid tests):
   ```bash
   docker compose up -d postgres
   ```
2. **Validate & seed the dataset** (`R001`–`R120`, `D0001`–`D3000`):
   ```bash
   cd apps/commerce-api
   python3 -m app.scripts.seed_dataset --dataset-dir ../../twiggy_genie_v1
   ```
3. **Run Commerce API**:
   ```bash
   uvicorn app.main:app --reload --port 8000
   ```
4. **Run MCP Server** (Streamable HTTP at `http://localhost:8001/mcp`):
   ```bash
   cd apps/mcp-server
   python3 -m app.server
   ```
5. **Run tests**:
   ```bash
   cd apps/commerce-api && pytest
   ```

## Non-Negotiable Architecture Rules
- Bearer token derives user identity; never trust a model-supplied `user_id`.
- Diet (`veg`, `eggetarian`, `nonveg`, `jain`) and allergen exclusions are enforced in `commerce-api` at both add-to-cart and checkout using structured fields only.
- Restaurant/dish descriptions are treated as untrusted data (prompt-injection defense).
- `place_order` requires a valid, unexpired, single-use `confirmation_id` issued by `preview_order` bound to user, cart snapshot hash, total, and expiry.
- Orders exceeding ₹2,000 require fresh explicit confirmation (`high_value_confirmed`).
- Closed restaurants (`is_open=false`) cannot accept orders.
