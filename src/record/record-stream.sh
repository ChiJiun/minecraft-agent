#!/bin/bash
# STREAM_RECORD_V1：把直播（真實畫面 HLS）以「每小時一段」錄成 mp4，只保留最新幾段。
#
# 省資源設計：
#   - ffmpeg -c copy 直接搬 H.264，不重新編碼（CPU 約 1%）。
#   - 在 VM 上預設讀本機 /srv/minecraft/bot/stream/live.m3u8，不走網路、不佔觀眾名額。
#   - 只保留最新 KEEP_SEGMENTS 段（含正在錄的那段），舊的自動刪；另有總容量與剩餘空間保險。
#   - 可選：每段錄完抽幾張畫面拼成一張縮圖總覽（只解關鍵幀，幾秒 CPU）。
#
# 環境變數（都有預設值）：
#   SRC                 輸入；預設本機 HLS，找不到就用 https://mc.chijiun.com/stream/live.m3u8
#   OUT_DIR             錄影存放處（預設 /srv/minecraft/recordings）
#   SEG_SECONDS         每段秒數（預設 3600，對齊整點切）
#   KEEP_SEGMENTS       保留幾段，含正在錄的（預設 2 = 這小時 + 上一小時）。
#                       依時間算：錄完超過 (KEEP_SEGMENTS-1) 段時間的檔才刪，
#                       所以直播斷線產生的零碎檔不會把上一小時擠掉。
#   MAX_TOTAL_MB        錄影資料夾上限（預設 3000）
#   MIN_FREE_MB         磁碟至少留多少（預設 2048）；不夠就刪最舊，仍不夠就暫停錄
#   STALL_SECONDS       檔案多久沒變大就判定卡住並重啟 ffmpeg（預設 90）
#   SHEET_DIR           縮圖總覽輸出資料夾；空字串 = 不產生（預設不產生）
#   SHEET_COLS/SHEET_ROWS 總覽排版（預設 4x3 = 12 張）
#   FFMPEG              ffmpeg 路徑；預設先找 PATH，再找 /srv/minecraft/client-proto/rootfs 內的
#   TZ                  檔名用的時區（預設 Asia/Taipei）
#   RECORD_RUN_SECONDS  測試用：跑幾秒後自動結束（預設 0 = 不結束）
set -u

export TZ="${TZ:-Asia/Taipei}"
LOCAL_SRC=/srv/minecraft/bot/stream/live.m3u8
if [ -z "${SRC:-}" ]; then
  if [ -f "$LOCAL_SRC" ]; then SRC="$LOCAL_SRC"; else SRC=https://mc.chijiun.com/stream/live.m3u8; fi
fi
OUT_DIR="${OUT_DIR:-/srv/minecraft/recordings}"
SEG_SECONDS="${SEG_SECONDS:-3600}"
KEEP_SEGMENTS="${KEEP_SEGMENTS:-2}"
MAX_TOTAL_MB="${MAX_TOTAL_MB:-3000}"
MIN_FREE_MB="${MIN_FREE_MB:-2048}"
STALL_SECONDS="${STALL_SECONDS:-90}"
SHEET_DIR="${SHEET_DIR:-}"
SHEET_COLS="${SHEET_COLS:-4}"
SHEET_ROWS="${SHEET_ROWS:-3}"
RECORD_RUN_SECONDS="${RECORD_RUN_SECONDS:-0}"
CHECK_EVERY="${CHECK_EVERY:-15}"
[ "$KEEP_SEGMENTS" -lt 1 ] && KEEP_SEGMENTS=1

mkdir -p "$OUT_DIR" || exit 1
LOG="$OUT_DIR/record.log"
log() { echo "[record] $(date -Is) $*" >> "$LOG"; }

# 單一實例
exec 9>"$OUT_DIR/.record.lock"
if ! flock -n 9; then echo "[record] already running" >&2; exit 0; fi

# ffmpeg：PATH 上的優先；VM 只有 client-proto rootfs 裡那份時，帶它的函式庫路徑
if [ -z "${FFMPEG:-}" ]; then
  if command -v ffmpeg >/dev/null 2>&1; then FFMPEG=ffmpeg
  else
    R=/srv/minecraft/client-proto/rootfs
    if [ -x "$R/usr/bin/ffmpeg" ]; then
      FFMPEG="$R/usr/bin/ffmpeg"
      export LD_LIBRARY_PATH="$R/usr/lib/aarch64-linux-gnu:$R/usr/lib/aarch64-linux-gnu/pulseaudio:$R/usr/lib/aarch64-linux-gnu/lapack:$R/usr/lib/aarch64-linux-gnu/blas:$R/lib/aarch64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
    else echo "[record] ffmpeg not found" >&2; exit 1; fi
  fi
fi
FFPROBE="${FFPROBE:-${FFMPEG%ffmpeg}ffprobe}"

FPID=
STOPPING=0
stop_ffmpeg() {
  [ -n "$FPID" ] || return 0
  # q 讓 ffmpeg 正常收尾；2 秒沒結束就 TERM，再不行 KILL
  kill -INT "$FPID" 2>/dev/null
  for _ in $(seq 1 20); do kill -0 "$FPID" 2>/dev/null || break; sleep 0.1; done
  kill -TERM "$FPID" 2>/dev/null; sleep 0.2; kill -KILL "$FPID" 2>/dev/null
  wait "$FPID" 2>/dev/null; FPID=
}
on_term() { STOPPING=1; stop_ffmpeg; log "stopped"; exit 0; }
trap on_term INT TERM

start_ffmpeg() {
  local in_opts=()
  case "$SRC" in
    http://*|https://*) in_opts=(-reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 10 -rw_timeout 20000000) ;;
  esac
  # m3u8_hold_counters：直播源重啟（序號歸零）或停住時，約 30 次重讀沒新片段就結束，交給外圈重啟
  nice -n 15 "$FFMPEG" -hide_banner -loglevel warning -nostdin \
    -live_start_index -1 -m3u8_hold_counters 30 "${in_opts[@]}" -i "$SRC" \
    -map 0:v -map 0:a? -c copy \
    -f segment -segment_time "$SEG_SECONDS" -segment_atclocktime 1 -reset_timestamps 1 -strftime 1 \
    -segment_format mp4 -segment_format_options movflags=+frag_keyframe+empty_moov+default_base_moof \
    "$OUT_DIR/mc-%Y%m%d-%H%M%S.mp4" >> "$OUT_DIR/ffmpeg.log" 2>&1 &
  FPID=$!
  log "ffmpeg started pid=$FPID src=$SRC seg=${SEG_SECONDS}s keep=$KEEP_SEGMENTS"
}

segments() { ls -1 "$OUT_DIR"/mc-*.mp4 2>/dev/null | sort; }   # 舊→新（檔名即時間）
newest() { segments | tail -n 1; }
dir_mb() { du -sm "$OUT_DIR" 2>/dev/null | awk '{print $1}'; }
free_mb() { df -Pm "$OUT_DIR" 2>/dev/null | awk 'NR==2{print $4}'; }

# 刪最舊的「已錄完」段（不動正在錄的那段）
delete_oldest_done() {
  local cur first
  cur=$(newest); first=$(segments | head -n 1)
  [ -n "$first" ] && [ "$first" != "$cur" ] || return 1
  rm -f "$first"; log "deleted $(basename "$first") ($1)"
}

seg_epoch() { # mc-YYYYmmdd-HHMMSS.mp4 → epoch
  local b; b=$(basename "$1" .mp4); b=${b#mc-}
  date -d "${b:0:8} ${b:9:2}:${b:11:2}:${b:13:2}" +%s 2>/dev/null
}

make_sheet() { # $1 = 這一段的起點 epoch；用此前一段時間內錄完的所有檔
  local since="$1" f list tmp n step dur=0 d label
  [ -n "$SHEET_DIR" ] || return 0
  mkdir -p "$SHEET_DIR" || return 0
  list="$SHEET_DIR/.sheet-list.txt"; : > "$list"
  for f in $(segments); do
    [ "$f" = "$(newest)" ] && continue
    [ "$(stat -c %Y "$f")" -ge "$((since - SEG_SECONDS - 120))" ] || continue
    [ "$(stat -c %s "$f")" -gt 65536 ] || continue
    echo "file '$f'" >> "$list"
    d=$($FFPROBE -v error -show_entries format=duration -of csv=p=0 "$f" 2>/dev/null | cut -d. -f1)
    dur=$((dur + ${d:-0}))
  done
  [ -s "$list" ] || { log "sheet skipped: no finished footage"; return 0; }
  [ "$dur" -gt 0 ] || dur=$SEG_SECONDS
  n=$((SHEET_COLS * SHEET_ROWS)); step=$(( dur / n )); [ "$step" -lt 1 ] && step=1
  label=$(date -d "@$((since - SEG_SECONDS))" +%Y%m%d-%H%M%S)
  tmp="$SHEET_DIR/.sheet-tmp.jpg"; rm -f "$tmp"
  # 只解關鍵幀（-skip_frame nokey），每 step 秒取一張，縮成 320 寬拼圖
  nice -n 19 "$FFMPEG" -hide_banner -loglevel error -nostdin -y -skip_frame nokey \
      -f concat -safe 0 -i "$list" \
      -vf "fps=1/$step,scale=320:-2,tile=${SHEET_COLS}x${SHEET_ROWS}:padding=2" \
      -frames:v 1 -q:v 4 "$tmp" 2>>"$OUT_DIR/ffmpeg.log"
  if [ -s "$tmp" ]; then
    mv -f "$tmp" "$SHEET_DIR/last-hour.jpg"
    printf '{"periodStart":"%s","footageSec":%s,"frames":%s,"madeAt":"%s"}\n' "$label" "$dur" "$n" "$(date -Is)" > "$SHEET_DIR/.last-hour.json.tmp" \
      && mv -f "$SHEET_DIR/.last-hour.json.tmp" "$SHEET_DIR/last-hour.json"
    log "sheet made for period from $label (${dur}s footage)"
  else
    rm -f "$tmp"; log "sheet failed for period from $label"
  fi
}

RETAIN_SECONDS=$(( (KEEP_SEGMENTS - 1) * SEG_SECONDS + ${RETAIN_SLACK:-120} ))
housekeep() {
  local now f cur cs
  now=$(date +%s); cur=$(newest)
  # 1) 保留時間：錄完（最後寫入）超過 RETAIN_SECONDS 的刪掉；空檔/零碎小檔錄完就刪
  for f in $(segments); do
    [ "$f" = "$cur" ] && continue
    if [ "$(stat -c %s "$f")" -le 65536 ]; then rm -f "$f"; log "deleted $(basename "$f") (empty)"; continue; fi
    if [ $((now - $(stat -c %Y "$f"))) -gt "$RETAIN_SECONDS" ]; then rm -f "$f"; log "deleted $(basename "$f") (keep=$KEEP_SEGMENTS)"; fi
  done
  # 2) 總容量上限
  while [ "$(dir_mb)" -gt "$MAX_TOTAL_MB" ]; do delete_oldest_done "over ${MAX_TOTAL_MB}MB" || break; done
  # 3) 磁碟剩餘空間
  while [ "$(free_mb)" -lt "$MIN_FREE_MB" ]; do delete_oldest_done "disk free < ${MIN_FREE_MB}MB" || break; done
  # 4) 整點切出新段 → 上一段時間的縮圖總覽
  [ -n "$cur" ] || return 0
  cs=$(seg_epoch "$cur")
  if [ -n "$cs" ] && [ $(( (cs + 3) % SEG_SECONDS )) -le 6 ] && [ "$cs" != "${LAST_SHEETED:-}" ]; then
    LAST_SHEETED=$cs; make_sheet "$cs"
  fi
}

log "recorder up (STREAM_RECORD_V1)"
T0=$(date +%s)
LAST_SIZE=-1; LAST_GROW=$(date +%s); PAUSED_UNTIL=0
LAST_SHEETED=$(seg_epoch "$(newest)" 2>/dev/null)   # 啟動前留下的舊檔不補做總覽
BACKOFF=5; STARTED_AT=0
while :; do
  now=$(date +%s)
  if [ "$RECORD_RUN_SECONDS" -gt 0 ] && [ $((now - T0)) -ge "$RECORD_RUN_SECONDS" ]; then
    stop_ffmpeg; housekeep; log "run limit reached"; exit 0
  fi
  if [ -z "$FPID" ] || ! kill -0 "$FPID" 2>/dev/null; then
    if [ -n "$FPID" ]; then
      wait "$FPID" 2>/dev/null; FPID=
      # 開起來不到 30 秒就掉（直播源還沒好）→ 退避 5→10→…→60 秒再試
      if [ $((now - STARTED_AT)) -lt 30 ]; then PAUSED_UNTIL=$((now + BACKOFF)); log "ffmpeg exited early, retry in ${BACKOFF}s"; BACKOFF=$((BACKOFF * 2)); [ "$BACKOFF" -gt 60 ] && BACKOFF=60
      else BACKOFF=5; log "ffmpeg exited, restarting"; fi
    fi
    if [ "$(free_mb)" -lt "$MIN_FREE_MB" ]; then
      if [ "$now" -ge "$PAUSED_UNTIL" ]; then log "disk low, paused 5 min"; PAUSED_UNTIL=$((now + 300)); fi
    elif [ "$now" -ge "$PAUSED_UNTIL" ]; then
      start_ffmpeg; STARTED_AT=$now; LAST_SIZE=-1; LAST_GROW=$now
    fi
  else
    size=$(stat -c %s "$(newest)" 2>/dev/null || echo 0)
    if [ "$size" != "$LAST_SIZE" ]; then LAST_SIZE=$size; LAST_GROW=$now
    elif [ $((now - LAST_GROW)) -ge "$STALL_SECONDS" ]; then
      log "no new data for ${STALL_SECONDS}s, restarting ffmpeg"; stop_ffmpeg; sleep 2; continue
    fi
    if [ "$(free_mb)" -lt "$MIN_FREE_MB" ] && [ "$(segments | grep -c .)" -le 1 ]; then
      log "disk low with only the current segment left, pausing"; stop_ffmpeg; PAUSED_UNTIL=$((now + 300))
    fi
  fi
  housekeep
  sleep "$CHECK_EVERY" & wait $!
done
