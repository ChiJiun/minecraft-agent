#!/bin/sh
# 取代 ExecStartPre sleep 30：mc-server port 就緒就立刻啟動 bot，
# 開機時 server 未就緒最多等 30 秒，逾時也放行交給 Restart 重試。
i=0
while [ $i -lt 60 ]; do
  if python3 -c 'import socket,sys; s=socket.socket(); s.settimeout(0.5); sys.exit(s.connect_ex(("127.0.0.1",25565)))' 2>/dev/null; then
    exit 0
  fi
  sleep 0.5
  i=$((i+1))
done
exit 0
