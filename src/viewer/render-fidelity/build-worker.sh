#!/usr/bin/env bash
# 重建 prismarine-viewer 的 public/worker.js（網頁端 mesh 產生器，跑在瀏覽器 web worker，不在 bot 行程）。
# 只換 worker：bot 線上的 index.js bundle 有另外 patch（重連、__duetRenderer），這裡不碰它。
#
# 用法: src/viewer/render-fidelity/build-worker.sh [輸出檔]
#   預設輸出 src/viewer/render-fidelity/dist/worker.js（只帶 1.21.4 資料，約 2MB；原版 worker.js 帶全部版本約 60MB）
#   需要 webpack 5：預設用 npx 臨時裝在 $WEBPACK_DIR（預設 ~/.cache/duet-webpack）
# 部署（遊戲 VM，靜態檔，不需重啟 mc-bot）：
#   cp node_modules/prismarine-viewer/public/worker.js{,.bak-pre-render-fidelity}
#   cp dist/worker.js node_modules/prismarine-viewer/public/worker.js
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
OUT="${1:-$HERE/dist/worker.js}"
WEBPACK_DIR="${WEBPACK_DIR:-$HOME/.cache/duet-webpack}"
PV="$REPO/node_modules/prismarine-viewer"
[ -d "$PV" ] || { echo "先在 repo 跑 npm install（需要 node_modules/prismarine-viewer）" >&2; exit 1; }
PV_VER=$(node -p "require('$PV/package.json').version")
[ "$PV_VER" = "1.33.0" ] || echo "警告: prismarine-viewer $PV_VER，patch 針對 1.33.0 寫的，請比對 viewer/lib 差異" >&2

if [ ! -x "$WEBPACK_DIR/node_modules/.bin/webpack" ]; then
  mkdir -p "$WEBPACK_DIR"
  (cd "$WEBPACK_DIR" && [ -f package.json ] || npm init -y >/dev/null; cd "$WEBPACK_DIR" && npm install --no-audit --no-fund webpack@5 webpack-cli@5 process buffer assert >/dev/null)
fi

# minecraft-data 跟 bot 用同一份（mineflayer 底下那份）：repo 頂層釘 3.97.0，新版 prismarine-chunk 會查 '26.1'
# 而丟錯，worker 一載入 1.21.4 就壞。找不到 mineflayer 的就退回頂層。
MCDATA=$(cd "$REPO" && node -p "const p=require('path');try{p.dirname(require.resolve('minecraft-data/package.json',{paths:[p.dirname(require.resolve('mineflayer/package.json'))]}))}catch(e){p.dirname(require.resolve('minecraft-data/package.json'))}")
(cd "$REPO" && node -e "const C=require('prismarine-chunk')(require('$MCDATA')('1.21.4'));new C({minY:-64,worldHeight:384})" 2>/dev/null) \
  || (cd "$REPO" && node -e "require('$MCDATA')('26.1')" 2>/dev/null) \
  || echo "警告: $MCDATA 可能跟 prismarine-chunk 版本不合，請在瀏覽器確認 worker 沒丟錯" >&2
# 在 repo 底下建暫存的 prismarine-viewer 副本（讓 require 能往上找到 repo 的 node_modules）
BUILD="$REPO/.render-fidelity-build"
rm -rf "$BUILD"
mkdir -p "$BUILD/viewer/lib"
cp -r "$PV/viewer/lib/." "$BUILD/viewer/lib/"
cp "$HERE/worker-src/models.js" "$HERE/worker-src/world.js" "$HERE/worker-src/worker.js" "$BUILD/viewer/lib/"
cp "$HERE/tints-1.21.4.json" "$BUILD/viewer/lib/"
cat > "$BUILD/webpack.worker.js" <<EOF
const webpack = require('$WEBPACK_DIR/node_modules/webpack')
const path = require('path')
const allowedWorkerFiles = ['blocks', 'blockCollisionShapes', 'tints', 'blockStates',
  'biomes', 'features', 'version', 'legacy', 'versions', 'version', 'protocolVersions']
const dataPaths = require('$MCDATA/minecraft-data/data/dataPaths.json').pc
const keepDirs = new Set()
for (const v of '${RF_VERSIONS:-1.21.4}'.split(',')) {
  for (const [kind, dir] of Object.entries(dataPaths[v] || {})) keepDirs.add(dir.replace(/^pc\//, '') + '/' + kind)
}
module.exports = {
  entry: './viewer/lib/worker.js',
  mode: 'production',
  output: { path: path.dirname('$OUT'), filename: path.basename('$OUT') },
  resolve: { alias: { 'minecraft-data': '$MCDATA' }, fallback: { zlib: false }, modules: ['node_modules', '$REPO/node_modules', '$WEBPACK_DIR/node_modules'] },
  resolveLoader: { modules: ['$WEBPACK_DIR/node_modules'] },
  plugins: [
    new webpack.ProvidePlugin({ process: 'process/browser' }),
    new webpack.ProvidePlugin({ Buffer: ['buffer', 'Buffer'] })
  ],
  externals: [
    function ({ context, request }, cb) {
      if (context.includes('minecraft-data') && request.endsWith('.json')) {
        const fileName = request.split('/').pop().replace('.json', '')
        if (!allowedWorkerFiles.includes(fileName)) return cb(null, [])
        // 只打包要用的版本（預設 1.21.4），不然 worker 會帶上幾十個版本的方塊資料（>150MB）
        const m = request.match(/data\/(pc|bedrock)\/([^/]+)\/[^/]+\.json\$/)
        if (m && m[2] !== 'common' && (m[1] !== 'pc' || !keepDirs.has(m[2] + '/' + fileName))) return cb(null, [])
      }
      cb()
    }
  ]
}
EOF
mkdir -p "$(dirname "$OUT")"
(cd "$BUILD" && "$WEBPACK_DIR/node_modules/.bin/webpack" --config webpack.worker.js ${RF_STATS:+--json="$RF_STATS"} > webpack.log 2>&1) || { tail -40 "$BUILD/webpack.log" >&2; exit 1; }
rm -rf "$BUILD"
echo "built $OUT $(du -h "$OUT" | cut -f1) md5=$(md5sum "$OUT" | cut -d' ' -f1)"
