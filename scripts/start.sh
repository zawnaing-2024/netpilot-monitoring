#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY="$ROOT/backend/.venv/bin/python"

if [ ! -x "$PY" ]; then
  echo "error: backend virtualenv not found. Run ./scripts/install.sh first." >&2
  exit 1
fi
if [ ! -f "$ROOT/frontend/dist/index.html" ]; then
  echo "error: frontend build not found. Run ./scripts/install.sh first." >&2
  exit 1
fi

HOST="${NETPILOT_HOST:-0.0.0.0}"
PORT="${NETPILOT_PORT:-8010}"

cd "$ROOT/backend"
echo "NetPilot AI on http://${HOST}:${PORT} (Ctrl+C to stop)"
exec "$PY" -m uvicorn app.main:app --host "$HOST" --port "$PORT"
