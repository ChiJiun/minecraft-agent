#!/usr/bin/env bash
# mc-bot 部署守門：嚴格減少重啟（直播每次重啟斷約 30 秒）
# 用法:
#   deploy-guard.sh check                 只查近2小時重啟次數與 bot 狀態，不部署
#   deploy-guard.sh static <local> <remote-path-under-/srv/minecraft>
#                                         靜態檔上傳，不重啟
#   deploy-guard.sh bot [--emergency "理由"]
#                                         批次部署 ${BOT_JS:-src/bot/bot.js}
#                                         強制: 語法檢查、備份、30分鐘冷卻、pending-changes 已累積
set -euo pipefail
SSH=(ssh -i ${SSH_KEY_PATH:-$HOME/.ssh/id_ed25519} -o ProxyCommand="python3 $(dirname "$0")/connect-proxy.py %h %p" -o StrictHostKeyChecking=accept-new ${GAME_VM_USER:-ubuntu}@${GAME_VM_HOST:?set GAME_VM_HOST})
SCP=(scp -i ${SSH_KEY_PATH:-$HOME/.ssh/id_ed25519} -o ProxyCommand="python3 $(dirname "$0")/connect-proxy.py %h %p" -o StrictHostKeyChecking=accept-new)
mode="${1:-check}"
# 部署互斥鎖：避免多 agent 同時部署/重啟（本機 flock + 遠端 lock 目錄，10 分鐘過期）
if [ "$mode" = "bot" ] || [ "$mode" = "static" ]; then
  exec 9>/tmp/mc-deploy.lock
  if ! flock -n 9; then echo "拒絕部署: 另一個 agent 正在部署（本機鎖）"; exit 1; fi
fi
case "$mode" in
  check)
    "${SSH[@]}" 'echo starts_2h=$(journalctl -u mc-bot --since "2 hours ago" --no-pager | grep -c "Starting muse"); systemctl is-active mc-bot mc-server; systemctl show mc-bot -p ActiveEnterTimestamp; journalctl -u mc-bot -n 5 --no-pager'
    ;;
  static)
    local_file="${2:?需要本地檔案}"; remote="${3:?需要遠端路徑}"
    case "$remote" in /srv/minecraft/*) ;; *) echo "拒絕: 靜態檔只能部署到 /srv/minecraft 底下"; exit 1;; esac
    "${SCP[@]}" "$local_file" "${GAME_VM_USER:-ubuntu}@${GAME_VM_HOST:?set GAME_VM_HOST}:$remote"
    echo "靜態檔已上傳，未重啟 mc-bot。請用 cache-bust 驗證直播頁。"
    curl -s -o /dev/null -w 'live_http=%{http_code}\n' --max-time 20 ${LIVE_URL:-http://127.0.0.1:3007}
    ;;
  bot)
    emergency=""
    if [ "${2:-}" = "--emergency" ]; then emergency="${3:?緊急部署需要理由}"; fi
    node --check "${BOT_JS:-src/bot/bot.js}"
    # ARCH_AUDIT_BATCH1 deploy test gate: targeted tests must pass before
    # restart; MC_DEPLOY_SKIP_TESTS=1 is an explicit logged override.
    if [ "${MC_DEPLOY_SKIP_TESTS:-}" = "1" ]; then
      echo "warning: MC_DEPLOY_SKIP_TESTS=1 skipping deploy test gate"
    else
      pkg="$(cd "$(dirname "$0")/.." && pwd)"
      if [ -d "$pkg/tests" ]; then
        # DEPLOY_GATE_FULL_V1: the whole suite, so a bot.js missing a
        # repo-side fix (whose test is in tests/) is refused before restart.
        if [ -f "$pkg/tests/run-all.js" ]; then
          echo "deploy test gate: full suite (tests/run-all.js)"
          (cd "$pkg" && node tests/run-all.js) || { echo "refusing deploy: deploy test gate failed (npm test)"; exit 1; }
        else
          echo "deploy test gate: targeted tests"
          (cd "$pkg" && node tests/test-comment-swallow.js && node tests/test-food-info.js && node tests/test-night-flee-surround.js && node tests/test-harness.js >/dev/null && node tests/test-no-hardcoded-numbers.js) || { echo "refusing deploy: deploy test gate failed"; exit 1; }
        fi
      fi
    fi
    last_start=$("${SSH[@]}" 'systemctl show mc-bot -p ActiveEnterTimestamp --value')
    last_epoch=$(date -d "$last_start" +%s); now_epoch=$(date +%s); age=$((now_epoch-last_epoch))
    starts=$("${SSH[@]}" 'journalctl -u mc-bot --since "2 hours ago" --no-pager | grep -c "Starting muse"')
    echo "近2小時重啟次數=$starts 距上次啟動=${age}s"
    if [ "$age" -lt 1800 ] && [ -z "$emergency" ]; then
      echo "拒絕部署: 冷卻未滿30分鐘。把修改累積到 pending-changes.md，批次再上。"
      echo "緊急狀況(死亡迴圈/直播已斷/安全問題)才可用 --emergency \"理由\"。"
      exit 1
    fi
    if [ -n "$emergency" ]; then echo "緊急部署理由: $emergency"; fi
    # 審計0255死亡#16:夜間海洋中重啟,bot重生錨點游泳被溺屍打死;危險時刻拒絕部署(MC_DEPLOY_FORCE=1 可強制)
    if [ "${MC_DEPLOY_FORCE:-}" != "1" ]; then
      danger=$("${SSH[@]}" 'python3 -c "
import json,time
try:
 s=json.load(open(\"/srv/minecraft/bot/state.json\"))
 age=time.time()-__import__(\"datetime\").datetime.fromisoformat(s[\"at\"].replace(\"Z\",\"+00:00\")).timestamp()
 hp=s.get(\"hp\",20); th=(s.get(\"threat\") or {}); near=(th.get(\"nearest\") or {}).get(\"dist\",99)
 if age<120 and (hp<12 or near<12 or (s.get(\"isNight\") and (s.get(\"oxygen\",20) or 20)<20)):
  print(\"hp\",hp,\"nearest\",near,\"oxygen\",s.get(\"oxygen\"),\"goal\",s.get(\"goal\"))
except Exception as e: print(\"state讀取失敗\",e)
"' || true)
      if [ -n "$danger" ]; then echo "拒絕部署: bot 處於危險狀態 $danger (等安全或 MC_DEPLOY_FORCE=1)"; exit 1; fi
    fi
    # 遠端互斥鎖：mkdir 原子操作，10 分鐘未釋放視為過期
    if ! "${SSH[@]}" 'lock=/srv/minecraft/bot/.deploy-lock; if [ -d "$lock" ] && [ $(( $(date +%s) - $(stat -c %Y "$lock") )) -lt 600 ]; then echo locked; exit 1; fi; rm -rf "$lock"; mkdir "$lock"'; then
      echo "拒絕部署: 遠端部署鎖被持有（另一個 agent 部署中）"; exit 1
    fi
    trap '"${SSH[@]}" "rm -rf /srv/minecraft/bot/.deploy-lock" || true' EXIT
    "${SSH[@]}" 'cp /srv/minecraft/bot/bot.js /srv/minecraft/bot/bot.js.bak-guard-$(date +%Y%m%d%H%M) && echo backup_ok'
    "${SCP[@]}" "${BOT_JS:-src/bot/bot.js}" ${GAME_VM_USER:-ubuntu}@${GAME_VM_HOST:?set GAME_VM_HOST}:/srv/minecraft/bot/bot.js
    "${SSH[@]}" '/opt/node/bin/node --check /srv/minecraft/bot/bot.js && sudo systemctl restart mc-bot && sleep 12 && systemctl is-active mc-bot mc-server && journalctl -u mc-bot -n 12 --no-pager'
    curl -s -o /dev/null -w 'live_http=%{http_code}\n' --max-time 20 ${LIVE_URL:-http://127.0.0.1:3007}
    ;;
  *) echo "用法: deploy-guard.sh check|static <local> <remote>|bot [--emergency 理由]"; exit 1;;
esac
