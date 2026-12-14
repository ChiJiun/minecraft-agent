#!/usr/bin/env bash
# NO_BLOCK_V1 watchdog: heartbeat stale >60s while mc-mindcraft active
# -> SIGUSR2 diagnostic/cpu-profile (handler in main.js; without a handler
# SIGUSR2 would kill Node) + restart once; second freeze in 30min
# -> rollback to mc-bot and verify it actually came up.
# Fixes: flock (no parallel runs), missing-heartbeat grace from
# ActiveEnterTimestamp (startup crash no longer silently ignored),
# pid match (stale heartbeat from previous process not double-counted).
set -u
HB=/srv/minecraft/bot/mindcraft-heartbeat.json
COUNT=/srv/minecraft/mindcraft/watchdog-freezes
exec 9>/tmp/mc-mindcraft-watchdog.lock
flock -n 9 || exit 0
systemctl is-active --quiet mc-mindcraft || exit 0
pid=$(systemctl show mc-mindcraft -p ExecMainPID --value)
now=$(date +%s)
if [ ! -f "$HB" ]; then
  entered=$(systemctl show mc-mindcraft -p ActiveEnterTimestamp --value)
  entered_s=$(date -d "$entered" +%s 2>/dev/null || echo "$now")
  [ $((now - entered_s)) -le 180 ] && exit 0 # startup grace
  echo "[watchdog] no heartbeat ${now} (active since $entered)"
else
  hb_pid=$(python3 -c "import json;print(json.load(open('$HB')).get('pid',''))" 2>/dev/null || echo "")
  age=$(( now - $(stat -c %Y "$HB") ))
  if [ -n "$hb_pid" ] && [ "$hb_pid" != "$pid" ]; then
    # heartbeat from previous process: only a freeze if new process is old
    entered=$(systemctl show mc-mindcraft -p ActiveEnterTimestamp --value)
    entered_s=$(date -d "$entered" +%s 2>/dev/null || echo "$now")
    [ $((now - entered_s)) -le 180 ] && exit 0
    echo "[watchdog] heartbeat pid $hb_pid != main pid $pid, age ${age}s"
  else
    [ "$age" -le 60 ] && exit 0
    echo "[watchdog] heartbeat stale ${age}s"
  fi
fi
[ -n "$pid" ] && [ "$pid" != 0 ] && kill -USR2 "$pid" 2>/dev/null || true
sleep 3
recent=0
mkdir -p "$(dirname "$COUNT")"
if [ -f "$COUNT" ]; then
  recent=$(awk -v n="$now" '$1 > n-1800 {c++} END {print c+0}' "$COUNT")
  awk -v n="$now" '$1 > n-1800' "$COUNT" > "$COUNT.tmp" && mv "$COUNT.tmp" "$COUNT"
fi
echo "$now" >> "$COUNT"
if [ "$recent" -ge 1 ]; then
  echo "[watchdog] second freeze in 30min, rollback mc-bot"
  systemctl disable --now mc-mindcraft || true
  systemctl enable --now mc-bot || true
  sleep 20
  if systemctl is-active --quiet mc-bot; then
    echo "[watchdog] rollback verified: mc-bot active"
  else
    echo "[watchdog] ALERT rollback FAILED: mc-bot not active, manual intervention needed"
  fi
else
  systemctl restart mc-mindcraft || true
fi
