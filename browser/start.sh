#!/usr/bin/env bash
# Screen :99 + noVNC on 6080 + Playwright MCP on 8931, all in one browser profile.
# Exits when any part stops, or after IDLE_MINUTES with nobody connected to 8931 or 6080.
set -euo pipefail

export DISPLAY=:99
Xvfb :99 -screen 0 1280x800x24 -nolisten tcp &
sleep 1
x11vnc -display :99 -localhost -forever -shared -nopw -quiet &
websockify --web /usr/share/novnc 6080 localhost:5900 &
npx --no-install playwright-mcp --host 0.0.0.0 --port 8931 \
  --allowed-hosts localhost:8931,127.0.0.1:8931 \
  --browser chromium --user-data-dir /home/node/profile --viewport-size 1280x720 &

stop_when_idle() {
  local idle=0
  while sleep 60; do
    if ss -Htn state established '( sport = :8931 or sport = :6080 )' | grep -q .; then
      idle=0
    else
      idle=$((idle + 1))
    fi
    if (( idle >= ${IDLE_MINUTES:-30} )); then
      echo "browser idle minutes=${IDLE_MINUTES:-30}, stopping"
      return 0
    fi
  done
}
stop_when_idle &

wait -n
