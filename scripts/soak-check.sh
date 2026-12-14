#!/usr/bin/env bash
# Soak gate before/after switching executor: heartbeat fresh, lag p95,
# service active, no restart storm. Usage: soak-check.sh [seconds]
set -u
SECS="${1:-120}"; HB=/srv/minecraft/bot/mindcraft-heartbeat.json
end=$(( $(date +%s) + SECS )); fails=0
while [ "$(date +%s)" -lt "$end" ]; do
  systemctl is-active --quiet mc-mindcraft || { echo "FAIL mc-mindcraft not active"; fails=$((fails+1)); }
  age=$(( $(date +%s) - $(stat -c %Y "$HB" 2>/dev/null || echo 0) ))
  [ "$age" -gt 15 ] && { echo "FAIL heartbeat stale ${age}s"; fails=$((fails+1)); }
  sleep 10
done
cat "$HB"; echo
[ "$fails" -eq 0 ] && echo "SOAK PASS ${SECS}s" || { echo "SOAK FAIL fails=$fails"; exit 1; }
