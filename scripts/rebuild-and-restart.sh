#!/bin/zsh
set -euo pipefail

cd /Users/patriciodussel/mission-control

MISSION_CONTROL_LABEL="com.patriciodussel.mission-control"
GUI_DOMAIN="gui/$(id -u)"
HEALTH_URLS=(
  "http://127.0.0.1:4000/api/tasks?status=inbox"
  "http://127.0.0.1:4000/api/workspaces?stats=true"
)

echo "[rebuild-and-restart] Building production bundle"
/bin/zsh /Users/patriciodussel/mission-control/scripts/build-production.sh

echo "[rebuild-and-restart] Restarting LaunchAgent $MISSION_CONTROL_LABEL"
launchctl kickstart -k "$GUI_DOMAIN/$MISSION_CONTROL_LABEL"
sleep 2

echo "[rebuild-and-restart] LaunchAgent status"
launchctl print "$GUI_DOMAIN/$MISSION_CONTROL_LABEL" | rg -n "state =|job state|pid =|last exit code"

for url in "${HEALTH_URLS[@]}"; do
  echo "[rebuild-and-restart] Health check $url"
  curl -I -fsS "$url" >/dev/null
done

echo "[rebuild-and-restart] OK"
