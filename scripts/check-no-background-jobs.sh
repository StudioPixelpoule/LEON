#!/usr/bin/env bash
# SÉCURITÉ-TESTS: the LEON started for the end-to-end tests reads and writes the
# production database, so it must start with its background work off (folder
# watch, conversions, fillings, clean-ups, enrichments, timers).
#
# Starts the built LEON with the same command and settings as the server
# Playwright starts on GitHub (e2e/playwright.config.ts), waits for it to
# answer, stops it, then checks its log: the line « Background jobs inactive »
# must be there, « Background jobs active » must not. Exits 1 otherwise.
#
# Same for Sentry (lib/sentry-switch.ts): only the Docker image of production
# sends errors to Sentry, so the log must say « Sentry error reporting
# inactive », and must not say « Sentry error reporting active ».
#
# Needs `next build` first. Usage: scripts/check-no-background-jobs.sh [port]
set -euo pipefail

PORT="${1:-3001}"
LOG="$(mktemp -t leon-boot.XXXXXX)"
INACTIVE='Background jobs inactive'
ACTIVE='Background jobs active'
SENTRY_INACTIVE='Sentry error reporting inactive'
SENTRY_ACTIVE='Sentry error reporting active'

# No npx wrapper: $! is the server itself, so stopping it stops everything
PWNED_PASSWORD_CHECK=off node_modules/.bin/next start --port "$PORT" > "$LOG" 2>&1 &
SERVER=$!

stop_server() {
  pkill -TERM -P "$SERVER" 2>/dev/null || true
  kill -TERM "$SERVER" 2>/dev/null || true
  wait "$SERVER" 2>/dev/null || true
}
trap stop_server EXIT

answered=false
for _ in $(seq 1 90); do
  if curl -sf -o /dev/null "http://localhost:${PORT}/api/health"; then
    answered=true
    break
  fi
  if ! kill -0 "$SERVER" 2>/dev/null; then break; fi
  sleep 1
done

stop_server
trap - EXIT

echo "Boot lines of the test server:"
grep -F '[BOOT]' "$LOG" || true

if [ "$answered" != true ]; then
  echo "::error::The test server did not answer on port ${PORT}"
  tail -n 40 "$LOG"
  exit 1
fi
if grep -qF "$ACTIVE" "$LOG"; then
  echo "::error::The test server started its background work: LEON_BACKGROUND_JOBS must not be « on » outside the Docker image"
  exit 1
fi
if ! grep -qF "$INACTIVE" "$LOG"; then
  echo "::error::The test server log does not say « ${INACTIVE} »"
  tail -n 40 "$LOG"
  exit 1
fi
if grep -qF "$SENTRY_ACTIVE" "$LOG"; then
  echo "::error::The test server sends its errors to Sentry: NEXT_PUBLIC_LEON_SENTRY must not be « on » outside the Docker image"
  exit 1
fi
if ! grep -qF "$SENTRY_INACTIVE" "$LOG"; then
  echo "::error::The test server log does not say « ${SENTRY_INACTIVE} »"
  tail -n 40 "$LOG"
  exit 1
fi
echo "OK: the test server starts with its background work off and sends nothing to Sentry"
