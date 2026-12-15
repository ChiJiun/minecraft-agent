#!/usr/bin/env bash
# 直播 loading 快取檢查 (LOADING_CACHE_V1)：用法 LIVE_URL=https://example.com scripts/loading-check.sh
# 只讀 header，不改任何設定。blocksStates 應 immutable 長快取；sw.js/index 應 no-cache。
set -u
BASE="${LIVE_URL:?set LIVE_URL, e.g. https://your-livestream.example}"
fail=0
check() { # name path expect-substring
  hdr=$(curl -sI -H 'Accept-Encoding: br,gzip' --max-time 20 "$BASE$2" | tr -d '\r')
  cc=$(printf '%s\n' "$hdr" | grep -i '^cache-control:' || true)
  cf=$(printf '%s\n' "$hdr" | grep -i '^cf-cache-status:' || true)
  echo "$1 $2 -> ${cc:-no-cache-control} ${cf}"
  case "$cc" in *"$3"*) ;; *) echo "  MISS expect cache-control contains: $3"; fail=1;; esac
}
check page / "no-cache"
check sw "/sw.js?v=check" "no-cache"
check worker /worker.js "stale-while-revalidate"
check blocksStates /blocksStates/1.21.4.json "immutable"
echo "註: 經 Cloudflare 時 blocksStates cf-cache-status 若為 DYNAMIC，代表 CDN 未快取 .json，"
echo "    需站長加 Cache Rule（見 docs/replication.md 第 6 節）；瀏覽器/SW 快取仍生效。"
exit "$fail"
