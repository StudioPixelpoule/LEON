#!/bin/sh
# Watchtower pre-update hook: postpone the update while somebody is watching.
#
# Watchtower runs this inside the running container before stopping it.
#   exit 75 (EX_TEMPFAIL) -> update skipped, retried at the next poll
#   exit 0                -> update proceeds
#
# Every path other than "LEON answered busy:true" exits 0: an application that
# is down or unreachable must stay updatable. Never let this script exit with
# another non-zero code: Watchtower 1.7.1 also skips the update in that case,
# whatever its documentation says.
#
# LEON_HEALTH_URL overrides the probed URL (used by the tests).

HEALTH_URL="${LEON_HEALTH_URL:-http://localhost:3000/api/health}"

body="$(curl --silent --max-time 10 "$HEALTH_URL" 2>/dev/null)" || exit 0

if printf '%s' "$body" | grep -Eq '"busy"[[:space:]]*:[[:space:]]*true'; then
  echo "LEON is busy (playback in progress): update postponed"
  exit 75
fi

exit 0
