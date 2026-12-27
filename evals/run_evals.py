"""End-to-end evaluation harness over twiggy_genie_v1/intents.json.

Evaluates the real path:
  user intent -> LangGraph agent -> authenticated MCP server -> commerce-api -> DB

Never mutates twiggy_genie_v1/intents.json or weakens expected outcomes.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

DEFAULT_INTENTS = Path(__file__).resolve().parents[1] / "twiggy_genie_v1" / "intents.json"


def load_intents(path: Path) -> list[dict]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if len(data) != 40:
        raise ValueError(f"Expected 40 baseline intents, got {len(data)}")
    return data


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Twiggy Genie end-to-end evaluations.")
    parser.add_argument("--intents", type=Path, default=DEFAULT_INTENTS)
    parser.add_argument("--limit", type=int, default=40)
    args = parser.parse_args()

    intents = load_intents(args.intents)[: args.limit]
    print(f"Loaded {len(intents)} immutable baseline intents from {args.intents}.")
    print("Next step: wire GEMINI_API_KEY, commerce-api, and mcp-server to execute full E2E runs.")


if __name__ == "__main__":
    main()
