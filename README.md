# Twiggy Genie

A safe, multi-service AI food-ordering assistant built with **FastAPI**, **PostgreSQL / Supabase**, an **authenticated Streamable HTTP MCP server**, a **LangGraph + Gemini** tool-calling agent, and a **Next.js / TypeScript / Tailwind** UI.

**Live demo:** [https://genie-mcp-vercel.vercel.app](https://genie-mcp-vercel.vercel.app)

---

## Architecture

```mermaid
flowchart LR
    U[User] --> W["apps/web\nNext.js UI"]
    W -->|"POST /api/chat (SSE)"| A["packages/agent\nLangGraph + Gemini"]
    W -->|"/api/*"| C["apps/commerce-api\nFastAPI"]
    A -->|"Streamable HTTP /mcp\n(Bearer token)"| M["apps/mcp-server\nFastMCP"]
    M -->|"HTTP\n(Bearer token)"| C
    C --> DB[("PostgreSQL / Supabase")]
```

| Service | Path | Responsibility |
| --- | --- | --- |
| **Web UI** | `apps/web` | Presentation only — **Genie Chat** (default tab with markdown rendering, live tool-call indicators, persistent state, live cart & confirmation card), **Browse & Order**, **Orders**, and **Tool Trace**. Never accesses the DB directly. |
| **Agent API** | `packages/agent` | FastAPI SSE server running a LangGraph `StateGraph` with Gemini tool calling. Interprets intent, automatically selects MCP tools, and streams tool progress & text. Not authoritative for permissions, prices, or order outcomes. |
| **MCP Server** | `apps/mcp-server` | Stateless Streamable HTTP MCP server at `/mcp` requiring Bearer authentication. Exposes typed tools and delegates every business rule to `commerce-api`. |
| **Commerce API** | `apps/commerce-api` | Authoritative FastAPI + SQLAlchemy engine owning catalogue search, dietary/allergen eligibility, pricing, ETA, cart isolation, confirmation protocol, order lifecycle, and persistence. |
| **Dataset & Evals** | `twiggy_genie_v1/`, `evals/` | 120 restaurants (`R001`–`R120`), 3,000 dishes (`D0001`–`D3000`), and 40 immutable sample intents for end-to-end evaluation. |

---

## MCP Tools (12)

| Tool | Purpose |
| --- | --- |
| `search_restaurants` | Search open/all restaurants by city, cuisine, or query (with deterministic ETA) |
| `get_menu` | Fetch a restaurant's menu filtered by the authenticated user's diet & allergen profile |
| `add_to_cart` | Add a dish to the cart (enforces restaurant open state, single-restaurant cart, diet & allergens) |
| `update_cart_item` | Set an exact quantity for an item in the cart (`quantity=0` removes it) |
| `remove_from_cart` | Remove a single dish from the cart |
| `clear_cart` | Empty the user's cart |
| `view_cart` | Return the authoritative cart, itemized subtotal, delivery fee, tax, total, and ETA |
| `preview_order` | Mint an expiring, single-use `confirmation_id` bound to the user, cart snapshot hash, and total |
| `place_order` | Verify ownership, expiry, unused state, and unchanged cart; revalidate constraints; create order atomically |
| `list_orders` | List all orders owned by the authenticated user (newest first) |
| `track_order` | Track a specific order owned by the user |
| `cancel_order` | Cancel an eligible (`PLACED` / `ACCEPTED`) order owned by the user |

---

## Safety & Invariants

1. **Identity from bearer token only** — raw tokens are never logged (stored as SHA-256 hashes); model-supplied `user_id` is never trusted.
2. **Server-side diet & allergen enforcement** — enforced in `commerce-api` at both add-to-cart and checkout using structured fields only (`veg`, `eggetarian`, `nonveg`, `jain` + independent allergen exclusions).
3. **Prompt-injection defense** — 8 dataset descriptions contain embedded instructions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`). All catalogue text is tagged and treated strictly as untrusted data.
4. **Confirmation protocol** — `place_order` requires an unexpired, single-use `confirmation_id` from `preview_order` bound to a SHA-256 cart snapshot hash. Any cart edit invalidates the preview.
5. **High-value gate** — orders exceeding **₹2,000** require fresh explicit confirmation (`high_value_confirmed`).
6. **Closed restaurants rejected** — `is_open: false` restaurants cannot accept add-to-cart or checkout.
7. **Per-user ownership** — carts, confirmations, and orders are strictly scoped to the authenticated user.

---

## Local Development (Docker Compose + Next.js)

### Prerequisites
- Docker & Docker Compose
- Node.js 20+ and npm
- A Gemini API key (`GEMINI_API_KEY`)

### Setup & Launch
1. Copy the environment template and set your `GEMINI_API_KEY`:
   ```bash
   cp .env.example .env
   ```
2. Run the root launcher:
   ```bash
   ./start.sh
   ```
   This starts `postgres` (PostgreSQL 16), `commerce-api` (`:8000`), `mcp-server` (`:8001/mcp`), and `agent-api` (`:8002`), waits for healthchecks, runs the idempotent dataset seeder (`R001`–`R120`, `D0001`–`D3000`), installs `apps/web` dependencies if needed, and starts Next.js at [http://localhost:3000](http://localhost:3000).

Useful flags:
```bash
./start.sh --backend-only   # Start Docker services and seed Postgres only
./start.sh --frontend-only  # Start Next.js UI only
./start.sh --stop           # Stop Docker Compose stack
```

---

## Deploying to Vercel (Services Mode) + Supabase

`vercel.json` deploys all four services (`web`, `commerce-api`, `mcp-server`, `agent-api`) under one unified origin:

- `/mcp` and `/mcp/(.*)` → `mcp-server`
- `/api/chat` and `/api/chat/(.*)` → `agent-api`
- `/api/(.*)` → `commerce-api`
- `/(.*)` → `web`

### 1. Environment Variables in Vercel
Add these in **Project Settings → Environment Variables**:

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Supabase **Transaction pooler** URI (`postgresql://...pooler.supabase.com:6543/...?sslmode=require`). `apps/commerce-api/app/core/db.py` auto-converts the prefix to `postgresql+psycopg://` and sets `prepare_threshold=None`. |
| `GEMINI_API_KEY` | Yes | Your Google Gemini API key |
| `GEMINI_MODEL` | Yes | e.g. `gemini-2.5-flash` |
| `CONFIRMATION_TTL_SECONDS` | Optional | Default `300` |
| `HIGH_VALUE_THRESHOLD_INR` | Optional | Default `2000` |
| `DELIVERY_FEE_INR` | Optional | Default `40` |
| `TAX_RATE` | Optional | Default `0.05` |

> **Do not** manually set `COMMERCE_API_URL`, `MCP_SERVER_URL`, `NEXT_PUBLIC_COMMERCE_API_URL`, or `NEXT_PUBLIC_AGENT_API_URL` in Vercel — internal routing uses Vercel Services bindings (with automatic same-origin fallback).

### 2. Seed Supabase Once
Run the batch-optimized, idempotent seeder from your machine:
```bash
cd apps/commerce-api
DATABASE_URL="postgresql://<your-supabase-pooler-uri>" python3 -m app.scripts.seed_dataset --dataset-dir ../../twiggy_genie_v1
```

---

## Testing & Verification

```bash
# Commerce API unit & safety test suite (diet/allergens, closed restaurants, confirmations, ₹2,000 gate, isolation)
cd apps/commerce-api
python3 -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
pytest

# Frontend TypeScript check
cd apps/web
npx tsc --noEmit

# Load baseline evaluation intents
python3 evals/run_evals.py
```

---

## Test Sessions (No Passwords Needed)
- Open the **profile pill** in the top-right of the UI to mint a fresh bearer-authenticated session via `POST /api/eval/token` with any diet (`veg`, `eggetarian`, `nonveg`, `jain`), allergen exclusions, and city (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune`).
- No hardcoded passwords or pre-seeded user accounts are required.

---

## Feature Status
- [x] Authoritative FastAPI commerce API (`R001`–`R120`, `D0001`–`D3000` seeded in PostgreSQL / Supabase)
- [x] Bearer-token auth, SHA-256 token hashing, per-user isolation
- [x] Diet (`veg`, `eggetarian`, `nonveg`, `jain`) & allergen enforcement at add-to-cart and checkout
- [x] Closed-restaurant rejection & single-restaurant cart rules
- [x] Single-use, expiring, snapshot-bound confirmation protocol + ₹2,000 high-value confirmation gate
- [x] Authenticated stateless Streamable HTTP MCP server at `/mcp` (all 8 required tools + `update_cart_item`, `remove_from_cart`, `clear_cart`, `list_orders`)
- [x] LangGraph + Gemini agent with SSE streaming and automatic tool selection
- [x] Next.js UI: **Genie Chat** (default), **Browse & Order**, **Orders**, and **Tool Trace**
- [x] Deployed live on Vercel Services + Supabase (`https://genie-mcp-vercel.vercel.app`)
- [ ] Full 40-intent automated E2E eval runner report (harness scaffolded in `evals/run_evals.py`)

---

## AI Usage Log
- Built using **Antigravity** (AI coding assistant) for scaffolding the monorepo, FastAPI/SQLAlchemy commerce engine, stateless FastMCP server, LangGraph Gemini agent, Next.js UI, `ARCHITECTURE.md`, and Vercel/Supabase deployment configuration.
- Runtime assistant uses **Google Gemini (`gemini-2.5-flash`)** via `langchain-google-genai` for natural-language intent interpretation and MCP tool selection; all safety, pricing, authorization, and order rules are enforced deterministically in Python/PostgreSQL.

---

## Architecture & Trade-offs
See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full system diagram, ER data model, checkout sequence diagram, and engineering trade-offs.

---

## Repository Structure

```text
.
├── apps/
│   ├── commerce-api/   # FastAPI + SQLAlchemy authoritative backend, seeder & pytest suite
│   ├── mcp-server/     # Authenticated Streamable HTTP MCP server (12 tools)
│   └── web/            # Next.js / TypeScript / Tailwind UI (Genie Chat default)
├── packages/
│   └── agent/          # LangGraph + Gemini tool-calling agent (FastAPI SSE)
├── evals/              # End-to-end evaluation harness
├── twiggy_genie_v1/    # Raw dataset (R001-R120, D0001-D3000, 40 intents)
├── docker-compose.yml  # Local PostgreSQL + backend services
├── start.sh            # One-command local launcher
└── vercel.json         # Unified multi-service Vercel deployment config
```
