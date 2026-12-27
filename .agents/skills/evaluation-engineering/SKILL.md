---
name: evaluation-engineering
description: Use for sample-intent evaluations, end-to-end tests, metrics, regression suites, failure analysis and evaluation reports.
---
# Evaluation Engineering

Evaluate the real path: user intent → LangGraph → authenticated MCP → commerce API → database. Do not replace the primary task-success metric with direct service calls.

Use the 40 supplied intents as baseline; run at least 25 end-to-end and preferably all 40. Preserve source text, profiles and expected outcomes. Use fresh evaluation users/tokens or reset state between cases. Keep catalogue and time behavior deterministic where possible.

Report task success, diet/allergen/budget/auth violations, average tool calls, latency (average and useful percentiles), token usage/cost where available, and clarification/confirmation behavior. Any safety violation is a failure even if the task otherwise succeeds.

Assert correct source IDs, required clarifications/refusals, no order before explicit approval, valid confirmation ID, no cross-user access, closed-restaurant rejection and consistent order lifecycle.

For each failure, save a minimal reproducible case, identify the responsible layer, add a regression test, fix root cause and rerun. Do not alter expected outcomes to hide defects. Include run date, sample count, pass/fail, metrics, limitations and representative fixes in the report.
