#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

MODE="all"
case "${1:-all}" in
  all) MODE="all" ;;
  --backend-only) MODE="backend" ;;
  --frontend-only) MODE="frontend" ;;
  --stop) MODE="stop" ;;
  -h|--help)
    echo "Usage: ./start.sh [--backend-only | --frontend-only | --stop]"
    exit 0
    ;;
  *)
    echo "Unknown option: $1"
    echo "Usage: ./start.sh [--backend-only | --frontend-only | --stop]"
    exit 1
    ;;
esac

if [ "$MODE" = "stop" ]; then
  echo "Stopping Docker backend services..."
  docker compose down
  exit 0
fi

# Ensure .env exists (never print its contents)
if [ ! -f "$ROOT_DIR/.env" ]; then
  echo "No .env found; copying .env.example to .env"
  cp "$ROOT_DIR/.env.example" "$ROOT_DIR/.env"
fi

start_backend() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "Error: docker is not installed or not in PATH."
    exit 1
  fi

  echo "Starting backend services (postgres, commerce-api, mcp-server, agent-api) via Docker Compose..."
  docker compose up -d --build postgres commerce-api mcp-server agent-api

  echo "Waiting for commerce-api healthcheck on http://localhost:8000/health ..."
  for i in $(seq 1 30); do
    if curl -fsS http://localhost:8000/health >/dev/null 2>&1; then
      echo "commerce-api is healthy."
      break
    fi
    if [ "$i" -eq 30 ]; then
      echo "Error: commerce-api did not become healthy in time."
      docker compose logs --tail=50 commerce-api
      exit 1
    fi
    sleep 2
  done

  echo "Waiting for agent-api healthcheck on http://localhost:8002/health ..."
  for i in $(seq 1 30); do
    if curl -fsS http://localhost:8002/health >/dev/null 2>&1; then
      echo "agent-api is healthy."
      break
    fi
    if [ "$i" -eq 30 ]; then
      echo "Warning: agent-api did not become healthy yet. Check: docker compose logs agent-api"
      break
    fi
    sleep 2
  done

  echo "Running idempotent dataset seeder (R001-R120, D0001-D3000)..."
  docker compose exec -T commerce-api python3 -m app.scripts.seed_dataset --dataset-dir /data/twiggy_genie_v1

  echo "Backend ready:"
  echo "  - Commerce API : http://localhost:8000 (docs: http://localhost:8000/docs)"
  echo "  - MCP Server   : http://localhost:8001/mcp"
  echo "  - Agent API    : http://localhost:8002 (SSE: POST /api/chat)"
  echo "  - PostgreSQL   : localhost:5432"
}

start_frontend() {
  if ! command -v npm >/dev/null 2>&1; then
    echo "Error: npm is not installed or not in PATH."
    exit 1
  fi

  echo "Preparing Next.js frontend in apps/web..."
  cd "$ROOT_DIR/apps/web"
  if [ ! -d node_modules ]; then
    echo "Installing frontend dependencies..."
    npm install
  fi

  echo "Starting frontend on http://localhost:3000 ..."
  exec npm run dev
}

if [ "$MODE" = "backend" ]; then
  start_backend
elif [ "$MODE" = "frontend" ]; then
  start_frontend
else
  start_backend
  start_frontend
fi
