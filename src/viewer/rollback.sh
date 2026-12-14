#!/bin/sh
# 回滾架構拆分：在 game VM 上以 sudo 執行。恢復 bot 直接持有 3007 + cam 由 bot 自動啟動。
set -e
systemctl disable --now mc-viewer mc-cam || true
rm -f /etc/systemd/system/mc-bot.service.d/split.conf
systemctl daemon-reload
systemctl restart mc-bot
sleep 12
systemctl is-active mc-bot mc-server
curl -s -o /dev/null -w 'live_http=%{http_code}\n' http://127.0.0.1:3007/
