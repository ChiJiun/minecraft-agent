#!/bin/sh
# MuseCam 真實客戶端旁觀串流 supervisor（由 mc-bot 子程序或手動啟動）
# 環境變數: CAM_W CAM_H CAM_RD(渲染距離) CAM_PARTICLES(0全/1減少/2最少) CAM_CLOUDS(true/false)
W=${CAM_W:-640}; H=${CAM_H:-360} # CPU優化:真實畫面為備選,640x360省llvmpipe/ffmpeg;絲滑預設不受影響
R=/srv/minecraft/client-proto/rootfs
G=/srv/minecraft/client-proto/game
STREAM=/srv/minecraft/bot/stream
mkdir -p "$STREAM" /srv/minecraft/cam
export HOME=/srv/minecraft/client-proto/home
mkdir -p $HOME/.cache
export LD_LIBRARY_PATH=$R/usr/lib/aarch64-linux-gnu:$R/usr/lib/aarch64-linux-gnu/dri:$R/usr/lib/aarch64-linux-gnu/pulseaudio:$R/usr/lib/aarch64-linux-gnu/lapack:$R/usr/lib/aarch64-linux-gnu/blas:$R/lib/aarch64-linux-gnu
export LIBGL_DRIVERS_PATH=$R/usr/lib/aarch64-linux-gnu/dri
export LIBGL_ALWAYS_SOFTWARE=1
# llvmpipe 執行緒: 4核留給 bot/server，渲染用 3 執行緒
export LP_NUM_THREADS=${LP_NUM_THREADS:-2}
export GALLIUM_DRIVER=llvmpipe
export PATH=$R/usr/bin:$PATH

# 效能選項（每次啟動套用）
O=$G/options.txt
setopt() { if grep -q "^$1:" $O; then sed -i "s|^$1:.*|$1:$2|" $O; else echo "$1:$2" >> $O; fi; }
setopt renderDistance ${CAM_RD:-4}
setopt simulationDistance 4
setopt graphicsMode 0
setopt particles ${CAM_PARTICLES:-2}
setopt renderClouds ${CAM_CLOUDS:-false}
setopt entityDistanceScaling ${CAM_ENTITY:-0.4}
setopt ao false
setopt mipmapLevels 0
setopt maxFps ${CAM_FPS:-24}
setopt enableVsync false
setopt guiScale 2
setopt fov 0.0
setopt bobView true
setopt hideGUI false
setopt gamma 1.0
setopt biomeBlendRadius 0
setopt entityShadows false
setopt tutorialStep none
setopt chatVisibility 2
# Sodium 效能: 樹葉/天氣快速、關 vignette、chunk builder 2 執行緒
python3 - <<EOF2
import json,pathlib
f=pathlib.Path("/srv/minecraft/client-proto/game/config/sodium-options.json")
try:
  d=json.loads(f.read_text())
  d.setdefault("quality",{}).update({"weather_quality":"FAST","leaves_quality":"FAST","enable_vignette":False})
  d.setdefault("performance",{})["chunk_builder_threads"]=1
  d.setdefault("advanced",{})["cpu_render_ahead_limit"]=1
  f.write_text(json.dumps(d,indent=2))
except Exception as e: print("sodium opts",e)
EOF2
setopt joinedFirstServer true

# 快速停止：java/ffmpeg 不理 SIGTERM，舊版只 kill 不 exit，
# systemd final-sigterm 等滿 90 秒才 SIGKILL，每次部署直播斷約 123 秒。
# 改為 TERM 後最多等 2 秒，仍活著就 SIGKILL 子程序群並立即 exit。
JPID=; FPID=; XPID=; RPID=
stop_children() {
  for p in $RPID $FPID $JPID $XPID; do kill -TERM $p 2>/dev/null; done
  i=0
  while [ $i -lt 20 ]; do
    alive=0
    for p in $RPID $FPID $JPID $XPID; do kill -0 $p 2>/dev/null && alive=1; done
    [ $alive -eq 0 ] && break
    sleep 0.1; i=$((i+1))
  done
  for p in $RPID $FPID $JPID $XPID; do kill -KILL $p 2>/dev/null; done
  wait 2>/dev/null
  JPID=; FPID=; XPID=; RPID=
}
cleanup() { stop_children; }
on_term() { trap - EXIT INT TERM; stop_children; exit 0; }
trap on_term INT TERM
trap cleanup EXIT

while true; do
  rm -f /tmp/.X99-lock
  $R/usr/bin/Xvfb :99 -xkbdir /usr/share/X11/xkb -screen 0 ${W}x${H}x24 > /srv/minecraft/cam/xvfb.log 2>&1 &
  XPID=$!
  sleep 1
  export DISPLAY=:99
  CP=$(find $G/libraries -name '*.jar' | grep -v '/asm/[^/]*/9\.6/' | tr '\n' ':')$G/client.jar
  cd $G
  MAIN=net.minecraft.client.main.Main
  if [ "${CAM_FABRIC:-1}" = "1" ]; then MAIN=net.fabricmc.loader.impl.launch.knot.KnotClient; fi
  nice -n 10 java -Xms1024M -Xmx1536M -XX:+UseG1GC -cp $CP $MAIN \
    --username MuseCam --version 1.21.4 --gameDir $G --assetsDir $G/assets --assetIndex 19 \
    --uuid 00000000-0000-3000-8000-000000000001 --accessToken 0 --userType legacy \
    --versionType release --width $W --height $H \
    --quickPlayMultiplayer 127.0.0.1:25565 > /srv/minecraft/cam/client.log 2>&1 &
  JPID=$!
  # 等加入世界後設旁觀跟隨（每 10 秒重申，bot 死亡/重生後自動恢復跟隨）
  (
    sleep 10
    while kill -0 $JPID 2>/dev/null; do
      python3 /srv/minecraft/cam/rcon.py "gamemode spectator MuseCam" "spectate muse MuseCam" >> /srv/minecraft/cam/rcon.log 2>&1
      sleep 30
    done
  ) &
  RPID=$!
  sleep 2
  rm -f $STREAM/*.ts $STREAM/live.m3u8
  nice -n 10 $R/usr/bin/ffmpeg -y -f x11grab -video_size ${W}x${H} -framerate ${CAM_FPS:-24} -i :99 \
    -c:v libx264 -preset superfast -tune zerolatency -pix_fmt yuv420p -r ${CAM_FPS:-24} -g 24 -threads 2 -x264-params scenecut=0 \
    -b:v 1200k -maxrate 1400k -bufsize 1200k \
    -f hls -hls_time 1 -hls_list_size 5 -hls_flags delete_segments+temp_file \
    -hls_segment_filename $STREAM/seg%05d.ts $STREAM/live.m3u8 > /srv/minecraft/cam/ffmpeg.log 2>&1 &
  FPID=$!
  echo "[cam] started ${W}x${H} rd=${CAM_RD:-5} java=$JPID ffmpeg=$FPID $(date -Is)" >> /srv/minecraft/cam/cam.log
  # 任一程序死亡就整組重啟
  while kill -0 $JPID 2>/dev/null && kill -0 $FPID 2>/dev/null; do sleep 2; done
  echo "[cam] process died, restarting $(date -Is)" >> /srv/minecraft/cam/cam.log
  cleanup; sleep 1
done
