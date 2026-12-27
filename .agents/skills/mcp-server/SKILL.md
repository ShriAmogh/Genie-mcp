---
name: mcp-server
description: Use for the MCP server, Streamable HTTP transport, bearer authentication, typed tool schemas and MCP client compatibility.
---
# MCP Server

Expose Streamable HTTP at `/mcp`. Require bearer authentication for user-scoped tools and resolve identity from the token on every request. Never accept model-supplied `user_id` as identity.

Implement typed schemas and clear descriptions for:
1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

Handlers validate arguments and call commerce services. Do not duplicate diet, allergen, price, ETA or order rules. Return concise structured results and safe structured errors.

`preview_order` creates an opaque, expiring ID bound to user, cart, cart snapshot/hash and total. `place_order` requires it and verifies owner, expiry, unused state and unchanged cart, revalidates constraints, then creates the order and consumes the ID atomically. A boolean `confirmed=true` is not sufficient.

Test discovery/listing and all handlers using an MCP client or Inspector, including invalid tokens, cross-user access and confirmation edge cases.
