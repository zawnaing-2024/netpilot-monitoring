#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "error: $1 is required but was not found in PATH" >&2
    exit 1
  }
}

need python3
need npm

python3 - <<'PY'
import sys
if sys.version_info < (3, 10):
    sys.exit("error: Python 3.10 or newer is required")
PY

echo "==> Installing backend dependencies"
if [ ! -d backend/.venv ]; then
  python3 -m venv backend/.venv
fi
backend/.venv/bin/python -m pip install --upgrade pip >/dev/null
backend/.venv/bin/python -m pip install -r backend/requirements.txt

if [ ! -f backend/.env ]; then
  echo "==> Creating backend/.env with a generated SECRET_KEY"
  secret="$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))')"
  sed "s|^SECRET_KEY=.*|SECRET_KEY=${secret}|" backend/.env.example > backend/.env
  chmod 600 backend/.env
fi

echo "==> Installing frontend dependencies"
cd frontend
npm ci
echo "==> Building frontend"
npm run build
cd "$ROOT"

echo
echo "NetPilot AI is installed."
echo "  Start it:  ./scripts/start.sh      -> http://127.0.0.1:${NETPILOT_PORT:-8010}"
echo "  Develop:   ./scripts/dev.sh        -> http://127.0.0.1:5173"
echo "  Docker:    ./scripts/docker.sh up  -> http://127.0.0.1:${NETPILOT_PORT:-8010}"
echo
echo "Admin credentials are in backend/.env (default admin / admin123)."
