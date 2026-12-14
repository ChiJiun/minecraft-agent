#!/bin/bash
# 從真實串流 HLS 抽一幀 + 附 state 摘要 meta。用法: frame-grab.sh <trigger>
set -u
TRIGGER="${1:-manual}"
R=/srv/minecraft/client-proto/rootfs
export LD_LIBRARY_PATH=$R/usr/lib/aarch64-linux-gnu:$R/usr/lib/aarch64-linux-gnu/dri:$R/usr/lib/aarch64-linux-gnu/pulseaudio:$R/usr/lib/aarch64-linux-gnu/lapack:$R/usr/lib/aarch64-linux-gnu/blas:$R/lib/aarch64-linux-gnu
DIR=/srv/minecraft/bot/vision/frames
mkdir -p "$DIR"
TS=$(date -u +%Y%m%dT%H%M%SZ)
OUT="$DIR/frame-$TS-$TRIGGER.jpg"
# HLS live edge: 取最後一幀
$R/usr/bin/ffmpeg -y -loglevel error -i /srv/minecraft/bot/stream/live.m3u8 \
  -frames:v 1 -q:v 3 "$OUT" 2>/dev/null
if [ ! -s "$OUT" ]; then echo "grab failed" >&2; exit 1; fi
# meta: state 摘要交叉驗證
/opt/node/bin/node -e '
const fs=require("fs");
try{
 const s=JSON.parse(fs.readFileSync("/srv/minecraft/bot/state.json","utf8"));
 const meta={at:new Date().toISOString(),trigger:process.argv[1],frame:process.argv[2],
  pos:s.pos,hp:s.hp,food:s.food,goal:s.goal,phase:s.phase,day:s.day,
  heldItem:s.heldItem,threat:s.threat&&s.threat.level,queue:s.queue};
 fs.writeFileSync(process.argv[2].replace(/\.jpg$/,".json"),JSON.stringify(meta,null,1));
}catch(e){console.error(e.message)}
' "$TRIGGER" "$OUT"
# 輪替: 保留最新 200 幀
ls -t "$DIR"/frame-*.jpg 2>/dev/null | tail -n +201 | while read -r f; do rm -f "$f" "${f%.jpg}.json"; done
echo "$OUT"
