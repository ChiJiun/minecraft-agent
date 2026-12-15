# render-fidelity：讓「絲滑」直播畫面接近原版 1.21.4

「絲滑」模式用 prismarine-viewer 1.33（three r128）在瀏覽器畫世界。
原本的 worker 和前端跟原版差很多，這個目錄把差異盡量補齊。
「真實」模式是 Fabric/Sodium 客戶端串流（`src/cam/run-cam.sh`），不在這裡。

## 跟原版的差異與處理

| 項目 | 改前 | 改後 |
|---|---|---|
| 光照 | 沒有天空光／方塊光，全部一樣亮 | 每個頂點帶 sky/block light，片段著色器套原版 lightmap（含 gamma、晝夜） |
| 平滑光照 | 只有 AO `(ao+1)/4` | 原版 AO 值 1 / 0.8 / 0.6 / 0.4，並對鄰格光照取平均 |
| 面明暗 | Lambert 跟著太陽方向 | 原版固定值：上 1、下 0.5、南北 0.8、東西 0.6 |
| 生態域染色 | 1.16.2 表，新生態域退回預設色，沒有混合 | 1.21.4 色表（`tints-1.21.4.json`），5×5 生態域混合 |
| 高度 | y<0 和 y≥256 的 section 不產生網格 | 依 minY／height 產生全高度 |
| 方塊更新後的光 | 不轉發 | 轉發光照更新，重建受影響 section |
| 天空與霧 | 固定色、球形霧 | 原版天空色（依溫度）、霧色、日出日落色、圓柱霧（R−clamp(R/10,4,64) 到 R） |
| 太陽／月亮 | 黑框貼圖 | 原版大小與距離，加法混合 |
| 雲 | 位置與速度不對 | y=192.33、每格 12 方塊、0.6 方塊/秒 |
| 實體光照 | 跟地形一樣 | 原版 0.4 環境光＋兩道 0.6 方向光，乘 lightmap |
| worker 大小 | 63MB | 約 2MB（只打包 1.21.4 資料） |

## 還做不到或沒做的

- 方塊變動後的光照是估計值，不是伺服器重算的完整光照。
- 沒有 mipmap，遠處材質會閃。
- 雲只有平面，沒有 fancy 立體雲。
- 實體光照是近似值；玩家模型還是 prismarine-viewer 的 1.16.4。
- 沒有天氣（雨、雪）。
- 沼澤草色的噪聲沒做。
- 視距 5 區塊，比一般原版設定短。
- 半透明方塊沒有逐面排序，水和玻璃重疊時可能順序不對。
- 方塊間偶爾有細亮線（改前就有，是 prismarine-viewer 的接縫問題）。
- 「真實」串流本身用低畫質設定（視距 4、fast、關平滑光照、關雲），所以它也不是原版預設畫面。

## 建置

```sh
# 需要 webpack 與 webpack-cli；WEBPACK_DIR 指向裝了它們的目錄
WEBPACK_DIR=/path/to/tools ./build-worker.sh      # 產生 dist/worker.js
python3 ../../frontend/build.py                   # 產生 src/frontend/dist/index.html
```

`minecraft-data` 一律用 mineflayer 自帶的版本（頂層 3.97.0 會讓 prismarine-chunk 出錯）。

## 部署（需要時再做）

1. 在 VM 上備份 `node_modules/prismarine-viewer/public/worker.js`。
2. 把 `dist/worker.js` 複製過去。
3. 照平常的 `deploy.sh` 部署 `index.html` 和 `sw.js`。`sw.js` 的快取名稱已升到 v3，否則已快取舊 worker 的觀眾不會拿到新版（worker.js 在 service worker 裡是 cache-first、不背景更新）。
4. 不需要重啟 bot；觀眾重新整理頁面即可。
5. 之後若要用 `src/frontend/split.py` 從線上版重新切模組，要在 SEGMENTS 的 60 與 70 之間補上新段落。

## 對照圖

`compare/` 有一個合成的 1.21.4 測試世界（`world-server.js`）與無頭瀏覽器截圖腳本（`shoot.mjs`）。

```sh
compare/build-test-index.sh
node compare/world-server.js <port> <index.html 路徑> <worker.js 路徑>
PUPPETEER_DIR=/path/to/puppeteer node compare/shoot.mjs <port> <輸出目錄>
```

場景有 overview、day、forest、pond、cave、deep、sunset、night。

## 測試

`tests/test-render-fidelity.js` 檢查網格的光照、面明暗、AO、染色、y<0，以及前端的原版數學。
它已經加進 `npm test`。
