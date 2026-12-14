#!/usr/bin/env bash
# MC 連線健康指標：重啟次數、直播 HTTP、bot 狀態、metrics/watchdog
# 用法: health-check.sh [--log]  --log 追加一筆到 health-log.md
set -uo pipefail
SSH=(ssh -i ${SSH_KEY_PATH:-$HOME/.ssh/id_ed25519} -o ProxyCommand="python3 $(dirname "$0")/connect-proxy.py %h %p" -o ConnectTimeout=15 ${GAME_VM_USER:-ubuntu}@${GAME_VM_HOST:?set GAME_VM_HOST})
live=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 ${LIVE_URL:-http://127.0.0.1:3007} || echo 000)
remote=$("${SSH[@]}" '
  echo starts_2h=$(journalctl -u mc-bot --since "2 hours ago" --no-pager | grep -c "Starting muse")
  echo starts_24h=$(journalctl -u mc-bot --since "24 hours ago" --no-pager | grep -c "Starting muse")
  echo active=$(systemctl is-active mc-bot)/$(systemctl is-active mc-server)
  echo since=$(systemctl show mc-bot -p ActiveEnterTimestamp --value)
  python3 - <<PY
import json
try:
  m=json.load(open("/srv/minecraft/bot/metrics.json"))
  print("metrics deaths=%s successRate=%s avgGapMs=%s pillar=%s watchdog=%s" % (m.get("deaths"),m.get("successRate"),m.get("avgGapMs"),m.get("pillar"),m.get("watchdogRestarts")))
except Exception as e: print("metrics unavailable",e)
try:
  s=json.load(open("/srv/minecraft/bot/state.json"))
  print("state v%s pos=%s hp=%s food=%s night=%s goal=%s threat=%s" % (s.get("schemaVersion"),s.get("pos"),round(s.get("hp",0),1),s.get("food"),s.get("isNight"),s.get("goal"),(s.get("threat") or {}).get("level")))
except Exception as e: print("state unavailable",e)
PY
' 2>&1)
echo "live_http=$live"
echo "$remote"
if [ "${1:-}" = "--log" ]; then
  printf '\n## %s live_http=%s\n%s\n' "$(date -Is)" "$live" "$remote" >> "${HEALTH_LOG:-health-log.md}"
  echo "已記錄 ${HEALTH_LOG:-health-log.md}"
fi
