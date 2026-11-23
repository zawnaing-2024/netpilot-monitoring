#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

command -v docker >/dev/null 2>&1 || {
  echo "error: docker is required. Install Docker Desktop or Docker Engine first." >&2
  exit 1
}

if docker compose version >/dev/null 2>&1; then
  COMPOSE=(docker compose)
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE=(docker-compose)
else
  echo "error: docker compose is required (Compose v2 plugin or docker-compose)." >&2
  exit 1
fi

ensure_env() {
  if [ ! -f .env ]; then
    secret="$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))' 2>/dev/null || openssl rand -base64 48 | tr -d '\n')"
    sed "s|^SECRET_KEY=.*|SECRET_KEY=${secret}|" .env.example > .env
    chmod 600 .env
    echo "==> Created .env with a generated SECRET_KEY"
  fi
}

port() {
  local value
  value="$(grep -E '^NETPILOT_PORT=' .env 2>/dev/null | tail -n1 | cut -d= -f2 || true)"
  echo "${value:-8010}"
}

wait_health() {
  local url="http://127.0.0.1:$(port)/api/health"
  printf "Waiting for %s" "$url"
  for _ in $(seq 1 30); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      echo " - ready"
      return 0
    fi
    printf "."
    sleep 2
  done
  echo
  echo "warning: health check did not pass yet. Inspect logs with: ./scripts/docker.sh logs" >&2
}

case "${1:-up}" in
  up)
    ensure_env
    "${COMPOSE[@]}" up -d --build
    wait_health
    echo "NetPilot AI: http://127.0.0.1:$(port)"
    ;;
  demo)
    ensure_env
    "${COMPOSE[@]}" --profile demo up -d --build
    wait_health
    echo "NetPilot AI:     http://127.0.0.1:$(port)"
    echo "Mock RouterOS:   http://127.0.0.1:$(grep -E '^MOCK_ROUTEROS_PORT=' .env 2>/dev/null | cut -d= -f2 || true)"
    echo "Add a REST device with host http://mock-routeros:8099 (admin / mockpass)."
    ;;
  down)
    "${COMPOSE[@]}" --profile demo down
    ;;
  restart)
    "${COMPOSE[@]}" --profile demo restart
    ;;
  logs)
    "${COMPOSE[@]}" --profile demo logs -f --tail=200
    ;;
  status)
    "${COMPOSE[@]}" --profile demo ps
    ;;
  build)
    "${COMPOSE[@]}" build
    ;;
  *)
    echo "usage: $0 [up|demo|down|restart|logs|status|build]" >&2
    exit 1
    ;;
esac
