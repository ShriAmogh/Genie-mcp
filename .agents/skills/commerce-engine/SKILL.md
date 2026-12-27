---
name: commerce-engine
description: Use for restaurant search, menu filtering, cart operations, pricing, ETA, checkout, order status and cancellation rules.
---
# Commerce Engine

Commerce services are the sole authority for eligibility, prices, availability, ETA, cart and order state. Preserve source IDs. Exclude closed restaurants from orderable results.

Diet mapping:
- `veg`: veg only
- `eggetarian`: veg and egg
- `nonveg`: veg, egg and nonveg
- `jain`: veg with `jain_friendly=true`
Apply allergen exclusions independently for every diet. Use structured fields; do not infer suitability from descriptions. Recheck at add-to-cart and checkout.

Every cart belongs to one authenticated user. Recalculate prices from catalogue data, never model arguments. Define and enforce whether carts can contain multiple restaurants; if unsupported, reject cross-restaurant additions clearly.

ETA = prep time + estimated travel time. Use restaurant coordinates and a documented distance/speed model. If user coordinates are absent, use a deterministic documented city-centre fallback. Do not imply live traffic precision.

Reject closed-restaurant checkout. Use lifecycle `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. Define cancellation eligibility and use transactions/concurrency controls.
