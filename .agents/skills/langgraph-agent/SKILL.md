---
name: langgraph-agent
description: Use for LangGraph workflow, graph state, Gemini tool calling, clarification, multi-turn cart edits, streaming and tool traces.
---
# LangGraph Agent

The agent interprets intent and orchestrates MCP tools. It is not authoritative for commerce rules or transaction outcomes.

Keep typed graph state for messages, parsed intent, missing fields, selected items, pending edits, latest tool result, checkout state and order reference. Identity comes from server-side auth; do not store secrets or unnecessary personal data.

Workflow:
1. Parse the request into structured intent.
2. Ask a focused question if essential information is missing.
3. Search restaurants/menus through MCP.
4. Resolve ambiguous choices with the user.
5. Add, remove or edit items through MCP.
6. Fetch authoritative cart and preview.
7. Show items, quantities, fees and total.
8. Wait for explicit approval.
9. Place order with the exact confirmation ID from preview.
10. Report only tool-confirmed order state.

Resolve follow-ups like “make it two” against current cart state. Any edit invalidates the old preview; preview again. Never fabricate tool results, IDs or prices. Handle retries without duplicate mutations. Stream tool status where supported and redact sensitive values from traces.
