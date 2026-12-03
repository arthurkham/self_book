#!/usr/bin/env bash
# Runs the E2E suite against a fresh, throwaway Compose stack (spec §7, ticket 11).
# Usage: pnpm e2e [playwright args], e.g. `pnpm e2e --grep @booking`.
set -euo pipefail
cd "$(dirname "$0")/.."

BASE_URL=http://localhost:8090
COMPOSE=(docker compose -p selfbook-e2e -f compose.yaml -f compose.stack.yaml -f compose.e2e.yaml)

cleanup() {
  echo "Removing the E2E stack…"
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

# Leftovers of an interrupted run would keep old data.
"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true

echo "Building and starting the E2E stack on ${BASE_URL}…"
"${COMPOSE[@]}" up -d --build

echo "Waiting for the stack…"
for _ in $(seq 1 90); do
  if curl -fsS "${BASE_URL}/api/health/live" >/dev/null 2>&1 &&
    curl -fsS -o /dev/null "${BASE_URL}/" 2>/dev/null; then
    ready=1
    break
  fi
  sleep 2
done
if [[ -z "${ready:-}" ]]; then
  echo "The E2E stack did not become ready in 3 minutes. Service status:" >&2
  "${COMPOSE[@]}" ps >&2
  "${COMPOSE[@]}" logs --tail 50 api web >&2
  exit 1
fi

E2E_BASE_URL="${BASE_URL}" pnpm --filter @selfbook/e2e exec playwright test "$@"
