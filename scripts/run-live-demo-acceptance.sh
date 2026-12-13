#!/bin/bash
# Disposable Debian Node container only. Never run on the host or a production service.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
npm ci --no-audit --no-fund >/tmp/live-npm.log 2>&1
npm run build
npm run lint
npm run test:unit -- --runInBand >/tmp/live-unit.log 2>&1
tail -n 10 /tmp/live-unit.log
apt-get update -qq >/tmp/live-apt.log 2>&1
apt-get install -y --no-install-recommends python3-venv curl xvfb xauth libgtk-3-0 libnss3 libasound2 libgbm1 libxss1 libxtst6 libnotify4 libatk-bridge2.0-0 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxrandr2 libatspi2.0-0 libsecret-1-0 libfuse2 >/tmp/live-apt-install.log 2>&1
python3 -m venv /tmp/radicale-venv
/tmp/radicale-venv/bin/pip install radicale >/tmp/live-pip.log 2>&1
echo RUNTIME_READY
set +e
FORK_TEST_SOURCE=abyss bash scripts/run-protocol-acceptance.sh live >/tmp/live-abyss.log 2>&1
a=$?
tail -n 70 /tmp/live-abyss.log
echo ABYSS_EXIT=$a
FORK_TEST_SOURCE=tasks bash scripts/run-protocol-acceptance.sh live >/tmp/live-tasks.log 2>&1
b=$?
tail -n 70 /tmp/live-tasks.log
echo TASKS_EXIT=$b
test "$a" = 0 && test "$b" = 0
