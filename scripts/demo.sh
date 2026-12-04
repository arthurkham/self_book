#!/usr/bin/env bash
# Laptop demo (ticket 16, spec §0.1): the full stack in Docker with realistic demo data.
# Needs only Docker; Node and pnpm are not required (except for `e2e`).
#
#   ./scripts/demo.sh            start (build on the first run); fills an empty database
#   ./scripts/demo.sh reset      replace all business data with fresh demo data (admin kept)
#   ./scripts/demo.sh totp       current two-factor code of the demo admin
#   ./scripts/demo.sh totp --qr  QR code to add the demo admin to an authenticator app
#   ./scripts/demo.sh down       stop the demo; its data is kept
#   ./scripts/demo.sh down -v    stop the demo and delete its data
#   ./scripts/demo.sh e2e        run the E2E suite against the running demo (needs pnpm)
#
# Everything acts on the Compose project `selfbook-demo` only: the dev database is never touched.
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT=selfbook-demo
URL=http://localhost:8080
ENV_FILE=.env.demo
COMPOSE=(docker compose -p "$PROJECT" --env-file "$ENV_FILE"
  -f compose.yaml -f compose.stack.yaml -f compose.demo.yaml)
# Host ports the demo publishes (all on 127.0.0.1): Caddy, Mailpit UI, Mailpit SMTP, PostgreSQL.
PORTS=(8080 8025 1025 5432)

say() { printf '%s\n' "$*"; }
fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

ensure_env_file() {
  if [[ ! -f "$ENV_FILE" ]]; then
    cp .env.demo.example "$ENV_FILE"
    say "Created $ENV_FILE from .env.demo.example (demo-only values)."
  fi
  # shellcheck disable=SC1090
  set -a && source "$ENV_FILE" && set +a
}

# For the commands that run the app. `down` does without: an outdated file must not keep a demo
# from being stopped or removed.
require_current_env_file() {
  ensure_env_file
  [[ -n "${ENCRYPTION_KEYS:-}" ]] ||
    fail "$ENV_FILE is from an older version (no ENCRYPTION_KEYS). Delete it and run again; see README, \"Run the demo\"."
}

ensure_docker() {
  docker info >/dev/null 2>&1 || fail "Docker is not running. Start Docker Desktop and try again."
}

demo_running() {
  [[ -n "$("${COMPOSE[@]}" ps --status running -q 2>/dev/null)" ]]
}

port_busy() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

# Compose project of the running container that publishes host port $1 (empty: none).
# `docker ps --filter publish=` matches the container port, so the host side of `.Ports`
# (e.g. `127.0.0.1:8080->80/tcp`) is matched instead.
port_project() {
  docker ps --format '{{.Label "com.docker.compose.project"}}|{{.Ports}}' |
    awk -F'|' -v p=":$1->" 'index($2, p) { print ($1 == "" ? "(no project)" : $1); exit }'
}

# Names the owner of a busy port and the command that frees it. The user stops it themselves.
explain_port() {
  local port=$1 project
  project=$(port_project "$port")
  case "$project" in
    selfbook) say "  port $port: dev stack (project selfbook) — stop it with: pnpm stack:down (or pnpm infra:down)" ;;
    selfbook-e2e) say "  port $port: E2E stack (project selfbook-e2e) — stop it with: docker compose -p selfbook-e2e down -v" ;;
    "") say "  port $port: a program outside Docker — see which one with: lsof -nP -iTCP:$port -sTCP:LISTEN" ;;
    "(no project)") say "  port $port: a Docker container outside Compose — see it with: docker ps" ;;
    *) say "  port $port: Docker project $project — stop it with: docker compose -p $project down" ;;
  esac
}

check_ports() {
  local busy=()
  for port in "${PORTS[@]}"; do
    if port_busy "$port"; then busy+=("$port"); fi
  done
  if ((${#busy[@]} > 0)); then
    say "The demo needs ports ${PORTS[*]} on 127.0.0.1, but some are in use:" >&2
    for port in "${busy[@]}"; do explain_port "$port" >&2; done
    exit 1
  fi
}

# Seconds left until $1 (a SECONDS value), capped at $2; 0 when the deadline has passed.
time_left() {
  local left=$(($1 - SECONDS))
  ((left < 0)) && left=0
  ((left > $2)) && left=$2
  echo "$left"
}

# A hard limit of 3 minutes in total: every request and pause is capped by the time left (and a
# request by 5 s), so a server that accepts the connection but never answers cannot stretch it.
wait_ready() {
  say "Waiting for the demo to be ready…"
  local deadline=$((SECONDS + 180)) t
  while t=$(time_left "$deadline" 5) && ((t > 0)); do
    if curl -fsS --max-time "$t" "$URL/api/health/live" >/dev/null 2>&1 &&
      t=$(time_left "$deadline" 5) && ((t > 0)) &&
      curl -fsS --max-time "$t" -o /dev/null "$URL/" 2>/dev/null; then
      return 0
    fi
    t=$(time_left "$deadline" 2)
    ((t > 0)) && sleep "$t"
  done
  say "The demo did not become ready in 3 minutes. Service status:" >&2
  "${COMPOSE[@]}" ps >&2
  "${COMPOSE[@]}" logs --tail 50 api web >&2
  exit 1
}

# Services, clients or bookings already present = a demo in progress: keep it.
business_rows() {
  "${COMPOSE[@]}" exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA -c \
    'SELECT (SELECT count(*) FROM services) + (SELECT count(*) FROM clients) + (SELECT count(*) FROM bookings)'
}

seed() {
  "${COMPOSE[@]}" run --rm --no-deps seed-demo node dist/db/seed-demo.js "$@"
}

print_info() {
  say ""
  say "Demo is running:"
  say "  Landing      $URL"
  say "  Admin        $URL/admin   ($BOOTSTRAP_ADMIN_EMAIL / $BOOTSTRAP_ADMIN_PASSWORD)"
  say "               then the code from the authenticator app: ./scripts/demo.sh totp [--qr]"
  say "  Emails       http://localhost:8025   (Mailpit)"
  say ""
  say "Fresh demo data: ./scripts/demo.sh reset    Stop: ./scripts/demo.sh down"
}

cmd_up() {
  ensure_docker
  require_current_env_file
  if ! demo_running; then check_ports; fi
  say "Building and starting the demo (the first run takes a few minutes)…"
  "${COMPOSE[@]}" up -d --build
  wait_ready
  local rows
  # Read first, then decide: a failed query must stop the script, not count as "data present".
  rows=$(business_rows) || fail "Could not read the demo database (see: ${COMPOSE[*]} logs postgres)."
  [[ "$rows" =~ ^[0-9]+$ ]] || fail "Unexpected answer from the demo database: '$rows'."
  if ((rows == 0)); then
    say "Empty database: filling it with demo data…"
    seed
  else
    say "Existing demo data kept (fresh data: ./scripts/demo.sh reset)."
  fi
  print_info
}

cmd_reset() {
  ensure_docker
  require_current_env_file
  demo_running || fail "The demo is not running. Start it with: ./scripts/demo.sh"
  say "Replacing all business data with fresh demo data (the admin account is kept)…"
  seed --reset
  print_info
}

# The current two-factor code (or QR) of the demo admin. A one-off container of the API image,
# so it needs only the built image, not a running demo.
cmd_totp() {
  ensure_docker
  require_current_env_file
  [[ -z "${1:-}" || "$1" == "--qr" ]] || fail "Unknown option: $1 (only --qr)"
  local tty=()
  [[ -t 1 ]] || tty=(-T)
  "${COMPOSE[@]}" run --rm --no-deps ${tty[@]+"${tty[@]}"} seed-demo node dist/cli/totp.js "$@"
}

cmd_down() {
  ensure_docker
  ensure_env_file
  if [[ "${1:-}" == "-v" || "${1:-}" == "--volumes" ]]; then
    say "Stopping the demo and deleting its data (project $PROJECT only)…"
    "${COMPOSE[@]}" --profile seed down -v --remove-orphans
  else
    "${COMPOSE[@]}" --profile seed down --remove-orphans
    say "Demo stopped; its data is kept (delete it with: ./scripts/demo.sh down -v)."
  fi
}

cmd_e2e() {
  require_current_env_file
  demo_running || fail "The demo is not running. Start it with: ./scripts/demo.sh"
  command -v pnpm >/dev/null || fail "pnpm is needed for the E2E tests (see README, Prerequisites)."
  E2E_BASE_URL="$URL" E2E_ADMIN_EMAIL="$BOOTSTRAP_ADMIN_EMAIL" E2E_ADMIN_PASSWORD="$BOOTSTRAP_ADMIN_PASSWORD" \
    E2E_ADMIN_TOTP_SECRET="$BOOTSTRAP_ADMIN_TOTP_SECRET" \
    pnpm --filter @selfbook/e2e exec playwright test "$@"
  say "The tests added their own services and bookings: restore the demo with ./scripts/demo.sh reset"
}

case "${1:-up}" in
  up) cmd_up ;;
  reset) cmd_reset ;;
  totp) shift && cmd_totp "$@" ;;
  down) cmd_down "${2:-}" ;;
  e2e) shift && cmd_e2e "$@" ;;
  -h | --help | help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) fail "Unknown command: $1 (see ./scripts/demo.sh --help)" ;;
esac
