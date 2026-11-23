#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY="$ROOT/backend/.venv/bin/python"
PORT="${NETPILOT_PORT:-8010}"

if [ ! -x "$PY" ]; then
  echo "error: backend virtualenv not found. Run ./scripts/install.sh first." >&2
  exit 1
fi

pids=()
cleanup() {
  trap - INT TERM EXIT
  for pid in "${pids[@]}"; do
    kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

echo "Mock RouterOS: http://127.0.0.1:8099 (admin / mockpass)"
(cd "$ROOT/backend" && exec "$PY" -m uvicorn scripts.mock_routeros:app --host 127.0.0.1 --port 8099) &
pids+=($!)

echo "API: http://127.0.0.1:${PORT}/api (docs at /docs)"
(cd "$ROOT/backend" && exec "$PY" -m uvicorn app.main:app --host 127.0.0.1 --port "$PORT" --reload) &
pids+=($!)

echo "UI: http://127.0.0.1:5173"
(cd "$ROOT/frontend" && exec npm run dev -- --host 127.0.0.1) &
pids+=($!)

wait
