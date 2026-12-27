# Twiggy Genie Web UI (`apps/web`)

Presentation-only Next.js / TypeScript / Tailwind frontend.

## Boundary rule
- Displays chat, tool traces, cart, preview confirmation modal, and order status.
- Calls the agent API / commerce API via HTTP with bearer auth.
- **Must not** access PostgreSQL directly.

## Next step
Initialize with `npx create-next-app@latest . --ts --tailwind --app` when ready to build the UI milestone.
