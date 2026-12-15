#!/usr/bin/env bash
# 測試用 index.js：repo 的 viewer-patch/client-index.js + 線上 bundle 才有的 window.__museRenderer。
# 只給本機對照截圖用，不部署（線上 index.js 另有重連 patch）。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../../.." && pwd)"
OUT="${1:-$HERE/out/index.js}"
WEBPACK_DIR="${WEBPACK_DIR:-$HOME/.cache/muse-webpack}"
PV="$REPO/node_modules/prismarine-viewer"
# minecraft-data 跟 bot 用同一份（mineflayer 底下那份）：repo 頂層釘 3.97.0，新版 prismarine-chunk 會查 '26.1'
# 而丟錯，worker 一載入 1.21.4 就壞。找不到 mineflayer 的就退回頂層。
MCDATA=$(cd "$REPO" && node -p "const p=require('path');try{p.dirname(require.resolve('minecraft-data/package.json',{paths:[p.dirname(require.resolve('mineflayer/package.json'))]}))}catch(e){p.dirname(require.resolve('minecraft-data/package.json'))}")
(cd "$REPO" && node -e "const C=require('prismarine-chunk')(require('$MCDATA')('1.21.4'));new C({minY:-64,worldHeight:384})" 2>/dev/null) \
  || (cd "$REPO" && node -e "require('$MCDATA')('26.1')" 2>/dev/null) \
  || echo "警告: $MCDATA 可能跟 prismarine-chunk 版本不合，請在瀏覽器確認 worker 沒丟錯" >&2
BUILD="$REPO/.render-fidelity-build-index"
rm -rf "$BUILD"; mkdir -p "$BUILD/lib"
cp -r "$PV/viewer" "$BUILD/viewer"
{ cat "$REPO/src/viewer/viewer-patch/client-index.js"; printf '\nwindow.__museRenderer = renderer\nwindow.__museViewer = viewer\n'; } > "$BUILD/lib/index.js"
cat > "$BUILD/webpack.index.js" <<CFG
const webpack = require('$WEBPACK_DIR/node_modules/webpack')
const path = require('path')
const blocked = ['blocksB2J', 'blocksJ2B', 'blockMappings', 'steve', 'recipes']
module.exports = {
  entry: './lib/index.js', mode: 'production',
  output: { path: path.dirname('$OUT'), filename: path.basename('$OUT') },
  resolve: { alias: { 'minecraft-data': '$MCDATA' }, fallback: { zlib: false, canvas: false }, modules: ['node_modules', '$REPO/node_modules', '$WEBPACK_DIR/node_modules'] },
  resolveLoader: { modules: ['$WEBPACK_DIR/node_modules'] },
  plugins: [
    new webpack.ProvidePlugin({ process: 'process/browser' }),
    new webpack.ProvidePlugin({ Buffer: ['buffer', 'Buffer'] }),
    new webpack.NormalModuleReplacementPlugin(/viewer[\/|\\\\]lib[\/|\\\\]utils/, './utils.web.js')
  ],
  externals: [function ({ context, request }, cb) {
    if (context.includes('minecraft-data') && request.endsWith('.json') && blocked.includes(request.split('/').pop().replace('.json', ''))) return cb(null, [])
    cb()
  }]
}
CFG
mkdir -p "$(dirname "$OUT")"
(cd "$BUILD" && "$WEBPACK_DIR/node_modules/.bin/webpack" --config webpack.index.js > webpack.log 2>&1) || { tail -40 "$BUILD/webpack.log" >&2; exit 1; }
[ -n "${KEEP_BUILD:-}" ] || rm -rf "$BUILD"
echo "built $OUT $(du -h "$OUT" | cut -f1)"
