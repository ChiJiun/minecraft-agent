#!/usr/bin/env bash
# NO_BLOCK_V1 soak gate: samples every 10s and aggregates (heartbeat age,
# lag p95/max, NRestarts delta, deaths delta, queue depth). A single final
# heartbeat read cannot prove a cross-night run. Usage: soak-check.sh [seconds]
# Cross-night: soak-check.sh 28800 (8h, >=2 MC nights). CSV beside heartbeat.
set -u
SECS="${1:-1200}"; HB=/srv/minecraft/bot/mindcraft-heartbeat.json
CSV=/srv/minecraft/bot/soak-$(date +%Y%m%d-%H%M).csv
echo "ts,hb_age,nrestarts,deaths,lag_p95,lag_max,hp,food,queue,action" > "$CSV"
start_nr=$(systemctl show mc-mindcraft -p NRestarts --value 2>/dev/null || echo 0)
start_deaths=$(python3 -c "import json;print(json.load(open('/srv/minecraft/bot/metrics.json'))['deaths'])" 2>/dev/null || echo 0)
end=$(( $(date +%s) + SECS )); fails=0; max_age=0; max_p95=0
while [ "$(date +%s)" -lt "$end" ]; do
  systemctl is-active --quiet mc-mindcraft || { echo "FAIL mc-mindcraft not active"; fails=$((fails+1)); }
  age=$(( $(date +%s) - $(stat -c %Y "$HB" 2>/dev/null || echo 0) ))
  [ "$age" -gt "$max_age" ] && max_age=$age
  [ "$age" -gt 15 ] && { echo "FAIL heartbeat stale ${age}s"; fails=$((fails+1)); }
  nr=$(systemctl show mc-mindcraft -p NRestarts --value 2>/dev/null || echo 0)
  read -r deaths p95 lmax hp food qlen action <<<"$(python3 - <<'PY' 2>/dev/null || echo "0 0 0 0 0 0 none"
import json
try: deaths = json.load(open('/srv/minecraft/bot/metrics.json'))['deaths']
except Exception: deaths = 0
try:
    h = json.load(open('/srv/minecraft/bot/mindcraft-heartbeat.json'))
    print(deaths, int(h['lag']['p95']), int(h['lag']['max']), h.get('hp',0), h.get('food',0), len(h.get('queue',[])), str(h.get('action','none')).replace(' ','_'))
except Exception: print(deaths, 0, 0, 0, 0, 0, 'none')
PY
)"
  [ "${p95:-0}" -gt "$max_p95" ] && max_p95=$p95
  echo "$(date -Is),$age,$nr,$deaths,$p95,$lmax,$hp,$food,$qlen,$action" >> "$CSV"
  sleep 10
done
end_nr=$(systemctl show mc-mindcraft -p NRestarts --value 2>/dev/null || echo 0)
end_deaths=$(python3 -c "import json;print(json.load(open('/srv/minecraft/bot/metrics.json'))['deaths'])" 2>/dev/null || echo 0)
echo "soak ${SECS}s max_hb_age=${max_age}s max_lag_p95=${max_p95}ms nrestarts_delta=$((end_nr-start_nr)) deaths_delta=$((end_deaths-start_deaths)) csv=$CSV"
[ "$((end_nr-start_nr))" -ge 2 ] && { echo "FAIL restart storm"; fails=$((fails+1)); }
[ "$max_p95" -gt 1000 ] && { echo "FAIL lag p95 ${max_p95}ms > 1000ms"; fails=$((fails+1)); }
cat "$HB" 2>/dev/null; echo
[ "$fails" -eq 0 ] && echo "SOAK PASS ${SECS}s" || { echo "SOAK FAIL fails=$fails"; exit 1; }
