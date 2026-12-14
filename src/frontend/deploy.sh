#!/usr/bin/env bash
# 前端部署：build → 防覆蓋檢查 → 靜態上傳（不重啟 mc-bot）→ 記錄 hash
# 防覆蓋：遠端現行 md5 必須等於 DEPLOYED_HASH 記錄值（或等於本次新版），
# 否則代表有其他 agent 直接改了線上檔，先 ./deploy.sh sync 拉回來重新拆分，不要硬蓋。
# 用法: ./deploy.sh          部署
#       ./deploy.sh check    只檢查遠端與記錄是否一致
#       ./deploy.sh sync     把線上 index.html 拉回 index.live.html（之後跑 split.py 重新拆分）
set -euo pipefail
cd "$(dirname "$0")"
SSH=(ssh -i ${SSH_KEY_PATH:-$HOME/.ssh/id_ed25519} -o ProxyCommand="python3 $(dirname "$0")/../../scripts/connect-proxy.py %h %p" -o StrictHostKeyChecking=accept-new ${GAME_VM_USER:-ubuntu}@${GAME_VM_HOST:?set GAME_VM_HOST})
SCP=(scp -i ${SSH_KEY_PATH:-$HOME/.ssh/id_ed25519} -o ProxyCommand="python3 $(dirname "$0")/../../scripts/connect-proxy.py %h %p" -o StrictHostKeyChecking=accept-new)
REMOTE=/srv/minecraft/bot/node_modules/prismarine-viewer/public/index.html
MIRROR=/srv/minecraft/bot/viewer-patch/index.html

remote_md5() { "${SSH[@]}" "md5sum $REMOTE" | awk '{print $1}'; }

case "${1:-deploy}" in
  sync)
    "${SCP[@]}" "${GAME_VM_USER:-ubuntu}@${GAME_VM_HOST:?set GAME_VM_HOST}:$REMOTE" index.live.html
    md5sum index.live.html
    echo "已拉回。跑 python3 split.py 重新拆分，git diff 檢查差異後 commit。"
    ;;
  check)
    echo "remote=$(remote_md5) recorded=$(cat DEPLOYED_HASH 2>/dev/null || echo none)"
    ;;
  deploy)
    python3 build.py
    new_md5=$(md5sum dist/index.html | awk '{print $1}')
    cur_md5=$(remote_md5)
    rec_md5=$(cat DEPLOYED_HASH 2>/dev/null || echo none)
    if [ "$cur_md5" != "$rec_md5" ] && [ "$cur_md5" != "$new_md5" ]; then
      echo "拒絕部署: 線上版 md5=$cur_md5 與記錄 $rec_md5 不符，有人繞過版控改了線上檔。"
      echo "先 ./deploy.sh sync 拉回、split.py 重新拆分、commit，再部署。"
      exit 1
    fi
    if [ "$cur_md5" = "$new_md5" ]; then echo "線上已是此版，無需部署。"; echo "$new_md5" > DEPLOYED_HASH; exit 0; fi
    "${SSH[@]}" "cp $REMOTE /srv/minecraft/bot/viewer-patch/index.html.bak-pre-frontend-\$(date +%Y%m%d%H%M)"
    "$(dirname "$0")/../../scripts/deploy-guard.sh" static "$PWD/dist/index.html" "$REMOTE"
    "$(dirname "$0")/../../scripts/deploy-guard.sh" static "$PWD/dist/index.html" "$MIRROR"
    verify=$(remote_md5)
    [ "$verify" = "$new_md5" ] || { echo "部署後 md5 不符: $verify != $new_md5"; exit 1; }
    echo "$new_md5" > DEPLOYED_HASH
    echo "部署完成 md5=$new_md5（靜態上傳，未重啟）。記得 git add -A && git commit。"
    ;;
  *) echo "用法: deploy.sh [deploy|check|sync]"; exit 1;;
esac
