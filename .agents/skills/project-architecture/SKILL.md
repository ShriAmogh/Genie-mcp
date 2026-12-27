---
name: project-architecture
description: Use for cross-component design, architecture changes, service boundaries and development workflow.
---
# Project Architecture

Keep a clear ownership boundary:
- Commerce API: authoritative business rules and database transactions.
- MCP: authenticated protocol adapter; delegates to commerce services.
- LangGraph: intent interpretation, clarification and tool sequencing.
- Web: presentation only.
- Evaluation harness: tests the real agent → MCP → commerce path.

Required flow: user → agent graph → authenticated MCP tool → commerce service → PostgreSQL → typed result → agent/UI.

Use typed, stable contracts and structured errors. Keep routers, schemas, services, repositories and models separate. Never let the LLM decide eligibility, price, permissions or order state. Never let UI or agent code mutate commerce tables directly.

Before changing architecture: trace the current call path, identify the owning layer, update boundary schemas, add unit/integration tests, and update docs/evaluations. Prefer deterministic rules, explicit state transitions, idempotency and observable failures.
