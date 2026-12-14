#!/bin/sh
# 單一實例鎖：避免多個 MuseCam 互踢（Connection Lost）
exec 9>/srv/minecraft/cam/cam.lock
if ! flock -n 9; then echo "[cam] already running, exit" >> /srv/minecraft/cam/cam.log; exit 0; fi
# Xvfb 需要 /usr/bin/xkbcomp，用 mount namespace overlay 補上，不動系統檔案
exec unshare -rm sh -c '
mount -t overlay overlay -o lowerdir=/usr/bin,upperdir=/srv/minecraft/client-proto/upper,workdir=/srv/minecraft/client-proto/work /usr/bin 2>/dev/null
exec /bin/sh /srv/minecraft/cam/run-cam.sh
'
