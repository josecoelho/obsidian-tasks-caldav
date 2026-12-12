#!/bin/bash
# Isolated test-runner only. Never points to a production calendar.
set -euo pipefail
export CALDAV_TEST_EXTERNAL_SERVERS=1
export CALDAV_TEST_RADICALE_URL=http://127.0.0.1:5232
workdir=$(mktemp -d)
radicale="${RADICALE_BIN:-/tmp/radicale-venv/bin/radicale}"
"$radicale" --server-hosts 127.0.0.1:5232 --auth-type none --rights-type owner_only --storage-filesystem-folder "$workdir/storage" >"$workdir/server.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; rm -rf "$workdir"' EXIT
ready=false
for i in {1..20}; do
  if curl -fsS "$CALDAV_TEST_RADICALE_URL/.web/" >/dev/null 2>&1; then ready=true; break; fi
  if ! kill -0 "$pid" 2>/dev/null; then cat "$workdir/server.log"; exit 1; fi
  sleep 1
done
if ! $ready; then cat "$workdir/server.log"; exit 1; fi
case "${1:-core}" in
  core) npm run test:core ;;
  matrix) npm test -- --runInBand ;;
  smoke) xvfb-run -a npm run test:wdio:ci ;;
  live) node scripts/prepare-wdio-vault.mjs
    FORK_TEST_SOURCE="${FORK_TEST_SOURCE:-abyss}" xvfb-run -a npx --no-install wdio run wdio.fork-acceptance.conf.mts ;;
  *) exit 2 ;;
esac
