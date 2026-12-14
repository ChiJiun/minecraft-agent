#!/usr/bin/env bash
# WATCHDOG_V2 (rollback only, no restart loop). Runs as root via systemd timer.
#   heartbeat fresh (-le 60s)            -> nothing
#   heartbeat stale                      -> SIGUSR2 = diagnostic dump only
#                                           (main.js handler; it no longer kills
#                                           the process), wait, re-check
#   recovered within RECHECK_SECS        -> log the stall, keep running
#   still stale                          -> rollback: disable mc-mindcraft,
#                                           enable mc-bot. Never restarts
#                                           mc-mindcraft, so a freeze can't
#                                           turn into a restart storm.
# Re-enabling mc-mindcraft after a rollback is a manual step.
set -u
HB=${HB:-/srv/minecraft/bot/mindcraft-heartbeat.json}
LOG=${LOG:-/srv/minecraft/mindcraft/watchdog.log}
RECHECK_SECS=${RECHECK_SECS:-20}
SYSTEMCTL=${SYSTEMCTL:-systemctl}
note() { echo "[watchdog] $(date -Is) $*"; mkdir -p "$(dirname "$LOG")" 2>/dev/null; echo "$(date -Is) $*" >> "$LOG" 2>/dev/null || true; }
hb_age() { echo $(( $(date +%s) - $(stat -c %Y "$HB" 2>/dev/null || echo 0) )); }
$SYSTEMCTL is-active --quiet mc-mindcraft || exit 0
[ -f "$HB" ] || exit 0
age=$(hb_age)
[ "$age" -le 60 ] && exit 0
note "heartbeat stale ${age}s, requesting diagnostic (USR2)"
pid=$($SYSTEMCTL show mc-mindcraft -p ExecMainPID --value)
[ -n "$pid" ] && [ "$pid" != 0 ] && kill -USR2 "$pid" 2>/dev/null || true
sleep "$RECHECK_SECS"
age=$(hb_age)
if [ "$age" -le 60 ]; then
  note "heartbeat recovered (${age}s) after stall; no action"
  exit 0
fi
note "heartbeat still stale ${age}s, rollback mc-mindcraft -> mc-bot (no restart)"
$SYSTEMCTL disable --now mc-mindcraft || true
$SYSTEMCTL enable --now mc-bot || true
