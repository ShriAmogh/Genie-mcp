# Twiggy Genie — Architecture

## 1. System Architecture

Twiggy Genie separates intent interpretation, protocol transport, authoritative commerce rules, persistence, and UI into four isolated services deployed under a single origin (Docker Compose locally, Vercel Services in production).

```mermaid
flowchart LR
    U[User Browser] --> W["apps/web\nNext.js / TS / Tailwind"]
    W -->|"POST /api/chat (SSE)"| A["packages/agent\nLangGraph + Gemini"]
    W -->|"/api/*"| C["apps/commerce-api\nFastAPI + SQLAlchemy"]
    A -->|"Streamable HTTP /mcp\nAuthorization: Bearer"| M["apps/mcp-server\nFastMCP (stateless)"]
    M -->|"HTTP + Bearer"| C
    C --> DB[("PostgreSQL 16\n(Local Docker / Supabase)")]
```

### Component Boundaries
- **`apps/commerce-api`**: Single source of truth for catalogue search, dietary/allergen eligibility, deterministic ETA, cart pricing, confirmation snapshot hashing, order lifecycle, and database transactions.
- **`apps/mcp-server`**: Stateless Streamable HTTP MCP server at `/mcp`. Validates arguments, forwards the caller's bearer token, and delegates all business logic to `commerce-api`. Never duplicates pricing, eligibility, or order rules.
- **`packages/agent`**: LangGraph `StateGraph` using Gemini tool calling. Interprets natural-language requests, automatically selects MCP tools, and streams tool progress + formatted responses via SSE. Not authoritative for permissions, prices, or order outcomes.
- **`apps/web`**: Presentation-only Next.js frontend with **Genie Chat** (default tab), **Browse & Order**, **Orders**, and **Tool Trace**. Never accesses PostgreSQL directly.

---

## 2. Data Model

```mermaid
erDiagram
    RESTAURANTS ||--o{ DISHES : has
    USERS ||--|| CARTS : owns
    USERS ||--o{ CONFIRMATIONS : creates
    USERS ||--o{ ORDERS : places
    CARTS ||--o{ CART_ITEMS : contains
    DISHES ||--o{ CART_ITEMS : referenced_by
    ORDERS ||--o{ ORDER_ITEMS : contains
    CONFIRMATIONS ||--|| ORDERS : consumed_by

    RESTAURANTS {
        string id PK "R001-R120"
        string name
        string city
        string cuisine
        text description "untrusted"
        float lat
        float lng
        float rating
        string open_hours
        bool is_open
        int price_band "1-4"
    }
    DISHES {
        string id PK "D0001-D3000"
        string restaurant_id FK
        string name
        string veg_type "veg|egg|nonveg"
        bool jain_friendly
        int spice_level "0-5"
        json allergens
        int price
        int prep_minutes
        float rating
    }
    USERS {
        string id PK
        string token_hash UK "SHA-256"
        string diet "veg|eggetarian|nonveg|jain"
        json allergens
        string city
        int budget
    }
    CARTS {
        string id PK
        string user_id FK "UK"
        string restaurant_id FK
    }
    CART_ITEMS {
        int id PK
        string cart_id FK
        string dish_id FK
        int quantity "1-50"
    }
    CONFIRMATIONS {
        string id PK "cfm_..."
        string user_id FK
        string cart_id FK
        string snapshot_hash "SHA-256"
        int total_inr
        bool requires_high_value_confirm
        datetime expires_at
        datetime consumed_at "nullable"
    }
    ORDERS {
        string id PK "ORD-..."
        string user_id FK
        string restaurant_id FK
        string confirmation_id FK "UK"
        string status "PLACED|ACCEPTED|...|CANCELLED"
        int subtotal_inr
        int delivery_fee_inr
        int tax_inr
        int total_inr
        int eta_minutes
    }
    ORDER_ITEMS {
        int id PK
        string order_id FK
        string dish_id
        string dish_name
        int unit_price_inr
        int quantity
        int line_total_inr
    }
```

### Dataset Invariants
- Raw dataset files in `twiggy_genie_v1/` are never mutated.
- Original IDs `R001`–`R120` and `D0001`–`D3000` are preserved as primary keys.
- `spice_level` allows `0..5` (430 dishes in the actual dataset have `spice_level: 0`).
- Seeding (`apps/commerce-api/app/scripts/seed_dataset.py`) validates counts, uniqueness, foreign keys, enums, coordinates, hours, and ranges, then batch-loads existing rows for fast idempotent upserts.

---

## 3. Confirmation & Checkout Flow

```mermaid
sequenceDiagram
    participant U as User
    participant A as LangGraph Agent
    participant M as MCP Server
    participant C as Commerce API
    participant DB as PostgreSQL

    U->>A: "Checkout my cart"
    A->>M: preview_order()
    M->>C: POST /api/checkout/preview (Bearer)
    C->>DB: Revalidate open status, diet & allergens
    C->>DB: Save Confirmation (SHA-256 snapshot hash, TTL=300s)
    C-->>U: Show itemized cart, total, confirmation_id & expiry
    U->>A: Explicit approval (+ high_value_confirmed if > ₹2,000)
    A->>M: place_order(confirmation_id, high_value_confirmed)
    M->>C: POST /api/orders (Bearer)
    C->>DB: Verify owner, unused, unexpired, unchanged hash & constraints
    C->>DB: Atomic UPDATE consumed_at WHERE consumed_at IS NULL
    C->>DB: Create Order + OrderItems & clear Cart
    C-->>U: Order ID + status PLACED
```

---

## 4. Key Trade-offs & Decisions

| Decision | Why | Trade-off |
| --- | --- | --- |
| **Single-restaurant carts** | Keeps ETA, fulfillment, and cancellation unambiguous and atomic. | Users must clear the cart before ordering from a different restaurant. |
| **Stateless Streamable HTTP MCP (`stateless_http=True`)** | Works cleanly across serverless functions on Vercel without sticky sessions. | Each MCP request creates a lightweight session context instead of reusing long-lived memory state. |
| **Same-origin Vercel Services routing + fallback** | Avoids CORS issues and uses Vercel service bindings (`COMMERCE_API_URL`, `MCP_SERVER_URL`), with request-origin fallback when binding vars are absent. | Adds a small intra-request HTTP hop between `agent-api` → `mcp-server` → `commerce-api`. |
| **SHA-256 hashed opaque bearer tokens** | Prevents raw token leakage in DB dumps or logs; `user_id` is always derived server-side. | Requires `POST /api/eval/token` (or profile modal) to mint sessions; no full OAuth/password flow yet. |
| **Structured fields only for diet/allergens** | Eliminates hallucinated or prompt-injected dietary claims (8 restaurant descriptions contain prompt injections). | Relies on dataset completeness; missing/unknown classifications fail closed. |
| **Deterministic Haversine ETA model** | Reproducible and testable with city-centre fallback (`24 km/h` average speed, min `5 min` travel). | Does not reflect live traffic conditions. |
| **Batch-loaded idempotent seeder** | Cuts remote Supabase seeding from ~5 min (3,120 individual `SELECT`s) to under 10 seconds. | Loads catalogue rows in memory during seeding (trivial at 3,120 rows). |
| **XSS-safe React markdown renderer** | Renders bold, italic, inline code, and lists cleanly without `dangerouslySetInnerHTML`. | Supports core markdown subset rather than full GFM. |

---

## 5. What I'd Do Next
1. Execute all 40 baseline intents in `evals/run_evals.py` end-to-end and publish latency, tool-call count, and safety violation metrics.
2. Add Alembic migrations and automated GitHub Actions CI running `pytest`, `tsc --noEmit`, and eval regressions.
3. Add persistent conversation threads (stored per user in Postgres) and real user login/OAuth beyond `/api/eval/token`.
4. Add order status progression simulation (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) and retry-safe idempotency keys on `add_to_cart` / `place_order`.
