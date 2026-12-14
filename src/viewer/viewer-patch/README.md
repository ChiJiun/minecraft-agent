# prismarine-viewer patch（2026-12-13，v2 HUD + 流暢 + 每位觀眾視角）

改了什麼：
- lib/mineflayer.js：
  - 視角：預設第一人稱；每位觀眾用 cookie `muse_view=first|third` 各自切換（server 依 socket handshake cookie 決定 position packet 是否帶 pitch）。
  - GET /view-mode 查詢預設模式；GET /toggle-view 切換預設模式（公開端點，任何人可切預設；已用 cookie 的觀眾不受影響）。
  - GET /status.json 與 socket.io `muse-status` 事件（HUD 連線帶 ?hud=1，每 500ms）：health/food/xp/座標/目標/hotbar 9 格/背包摘要。
  - socket.io transports 明確 ['websocket','polling']。
- public/index.html：HUD 疊加（快捷欄圖示+數量+選中高亮、愛心、飢餓、經驗條、準星、目標/座標小字）、切換視角按鈕（寫 cookie 後 reload）。
  物品圖示用 textures/1.21.4/items，找不到退 blocks，再退名稱文字。
- public/index.js（重建 bundle）：client 位置/視角插值緩衝 450ms、DPR 上限 1.25、websocket 優先、第三人稱鏡頭跟隨平滑。
  原始 bundle 備份 index.js.orig-bundle；重建 source 在 lib/index.js（本目錄副本）。

npm 重裝後套回：複製 mineflayer.js→node_modules/prismarine-viewer/lib/，index.html 與 index.js→node_modules/prismarine-viewer/public/，
然後 sudo systemctl restart mc-bot。原始檔：mineflayer.js.orig / index.html.orig / index.js.orig-bundle。

## 速度/漂浮修復（2026-12-13）
- client 插值緩衝 450ms→180ms；第一人稱相機直接定位（不用 setFirstPersonCamera 的每幀 50ms tween 追趕，那是滯後滑行漂浮主因）。
- 眼睛高度 1.62，加 view bobbing（步伐週期約 2.2 格、振幅 0.04、微 roll），window.__museStats() 可查 packet 數與套用速度。
- 備份：index.js.bak-pre-speedfix、client-index.js.bak-pre-speedfix。只換靜態檔，未重啟 mc-bot。

## 視角原版一致性（2026-12-13）
- FOV 75→70（原版預設），near plane 0.1→0.05；bundle 直接 patch PerspectiveCamera 參數並暴露 window.__museCam/__museCamInfo。
- 疾跑 dynamic FOV：index.html 依座標速度估算，疾跑 FOV 70→77 平滑過渡。
- 準星改原版式十字 + mix-blend-mode:difference 反色；手持物品模型右下角（手臂+物品圖示、揮動/切換動畫，第三人稱隱藏）；寬螢幕 HUD 放大 1.18 倍接近原版 GUI scale。
- 備份：index.js.bak-pre-viewfix、index.html.bak-pre-viewfix、client-index.js.bak-pre-viewfix。只換靜態檔，未重啟 mc-bot。client-index.js 為對應原始碼（下次 webpack 重建時含 FOV 設定）。

## 連線韌性（2026-12-13）
- 問題：各 agent 頻繁重啟 mc-bot 部署，viewer 每次斷約 30 秒，頁面立刻跳紅色「連線中斷」，
  且重連時 server 再送 version 觸發 setVersion→resetWorld，地形被清空重載。
- index.html：中斷 4 秒寬限不顯示，之後琥珀色「重連中」橫幅含已中斷秒數/嘗試次數，保留最後畫面與 HUD；
  hudSocket 明確指數退避無限重連（500ms→5s）；看門狗 status 逾 8 秒未更新判定假連線，
  中斷期間輪詢 status.json，伺服器恢復即主動拉起 hud 與主 socket；分頁隱藏暫停不觸發橫幅。
- bundle（patch-bundle.py 直接 patch minified bundle）：主 socket 同樣退避重連；
  暴露 window.__museSocket；version 只第一次 setVersion+listen，重連保留地形、chunk 由既有 listener 覆寫，
  並 dispatch muse-reconnected 事件。index.js 版本參數 bump 為 v=20261213k 破 immutable 快取。
- 備份：index.html.bak-pre-reconnect、index.js.bak-pre-reconnect（public 與 viewer-patch 各一份）。
  只換靜態檔，未重啟 mc-bot。注意：重連後遠處舊 chunk 不主動清除，bot 回到該處時 server 會送新 chunk 覆寫。
