#!/usr/bin/env bash
# EXEC_SINGLE_V3 watchdog: heartbeat stale >60s while mc-mindcraft active
# -> diagnostic report (SIGUSR2) + restart once; second freeze in 30min
# -> rollback to mc-bot. Runs as root via systemd timer.
set -u
HB=/srv/minecraft/bot/mindcraft-heartbeat.json
COUNT=/srv/minecraft/mindcraft/watchdog-freezes
systemctl is-active --quiet mc-mindcraft || exit 0
[ -f "$HB" ] || exit 0
age=$(( $(date +%s) - $(stat -c %Y "$HB") ))
[ "$age" -le 60 ] && exit 0
echo "[watchdog] heartbeat stale ${age}s"
pid=$(systemctl show mc-mindcraft -p ExecMainPID --value)
[ -n "$pid" ] && [ "$pid" != 0 ] && kill -USR2 "$pid" 2>/dev/null || true
sleep 3
now=$(date +%s); recent=0
if [ -f "$COUNT" ]; then
  recent=$(awk -v n="$now" '$1 > n-1800 {c++} END {print c+0}' "$COUNT")
fi
echo "$now" >> "$COUNT"
if [ "$recent" -ge 1 ]; then
  echo "[watchdog] second freeze in 30min, rollback mc-bot"
  systemctl disable --now mc-mindcraft || true
  systemctl enable --now mc-bot || true
else
  systemctl restart mc-mindcraft || true
fi
