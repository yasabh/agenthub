#!/usr/bin/env bash
# Screen :99 + noVNC on 6080 + Chromium + Playwright MCP on 8931 (attached over CDP), one profile;
# plus the shot service on 8932 for the canvas comments (shot.mjs, its own headless Chromium).
# Exits when any part stops, or after IDLE_MINUTES with nobody connected to 8931 or 6080.
set -euo pipefail

export DISPLAY=:99
Xvfb :99 -screen 0 1280x800x24 -nolisten tcp &
sleep 1
x11vnc -display :99 -localhost -forever -shared -nopw -quiet &
websockify --web /usr/share/novnc 6080 localhost:5900 &

# Chromium starts with the container, so noVNC shows a window right away;
# Playwright MCP attaches to it over CDP (port 9222 stays inside the container).
# --no-sandbox: the container drops all capabilities, as Playwright's own launch does.
# Closing the last tab closes Chromium: reopen it instead of stopping the container.
chrome=$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome | head -n1)
while true; do
  # a recreated container has a new hostname, so Chromium takes the old lock for another
  # computer's and refuses the profile; only this container ever uses it
  rm -f /home/node/profile/Singleton{Lock,Cookie,Socket}
  "$chrome" --no-sandbox --no-first-run --no-default-browser-check \
    --user-data-dir=/home/node/profile --window-position=0,0 --window-size=1280,800 \
    --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 about:blank || true
  sleep 1
done &
until bash -c 'exec 3<>/dev/tcp/127.0.0.1/9222' 2>/dev/null; do sleep 0.5; done

npx --no-install playwright-mcp --host 0.0.0.0 --port 8931 \
  --allowed-hosts localhost:8931,127.0.0.1:8931 \
  --cdp-endpoint http://127.0.0.1:9222 &
node /app/shot.mjs &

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
