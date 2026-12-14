# Minecraft Play and Livestream

## 環境與邊界

- 遊戲跑在 game VM VM（Ubuntu 22.04 ARM64，4 核 24 GB），伺服器是 Paper 1.21.4，路徑 `/srv/minecraft/server`，只聽 127.0.0.1:25565，離線模式，版本固定 1.21.4，不要升級。

- bot 在 `/srv/minecraft/bot/bot.js`，用 mineflayer 4.39.1、mineflayer-pathfinder、prismarine-viewer 1.33.0，username 是 muse，不要改名，改名會變成新玩家並失去背包與位置。

- Node 22 在 `/opt/node/bin`，用這個，不要另外安裝全域 Node。插件只裝在 `/srv/minecraft/bot` 內並固定版本，先確認與 1.21.4 相容。

- 直播是 prismarine-viewer，port 固定 3007，公開網址 $LIVESTREAM_URL ，改 port 直播就斷。預設第一人稱，視角可切換，流暢優先於延遲。

- 這台也是家人主機。絕對不要修改、讀取或重啟 `/opt/vpn-panel`、`/opt/selfhosted-vpn`、vpn-panel、xray-gateway、singbox-gateway、`/opt/devspace-fork`、`/etc/devspace`、devspace、`/etc/cloudflared`、cloudflared、Tailscale 設定、iptables、SSH 設定、其他使用者家目錄。

- 需要新的對外網址或 port，先問使用者，不要自己改 Cloudflare 或防火牆。只動 `/srv/minecraft` 和 mc-bot、mc-server 兩個服務。

## 連線與部署

- Muse 的 VM 原始 TCP 對外被擋，直接 SSH 到公開 IP 連不上。先確認 Tailscale 已連線，再用 ProxyCommand 經 Tailscale tunnel 連 game VM。


- 改 bot.js 前先備份，原始隨機走動範本備份是 `bot.js.bak-20261213`，保留它。寫入前用 `/opt/node/bin/node --check` 驗證語法。

- **修好就部署（2026-12-13 使用者明確指示，取代先前 30 分鐘冷卻）**：
  - 每次東西有修就部署，不要累積等待冷卻。使用者接受重啟時直播短暫中斷約 30 秒。
  - 靜態檔（viewer 的 index.html/index.js bundle 等）只上傳檔案、**不重啟 mc-bot**，用 cache-bust 驗證即可。
  - bot.js 修改驗證通過（node --check、備份）後立即部署重啟；仍避免多個 agent 同時部署，用 deploy-guard 互斥鎖協調，部署前確認 bot 非戰鬥/非低血危險時刻。
  - 部署一律走 `<workspace>/minecraft/...`，不要手打 restart。
  - 真的部署後等 log 出現進入世界與 viewer port 3007，再確認 $LIVESTREAM_URL 回 200，才算完成；並在報告註明本次重啟次數與理由。

- 看狀態用 `journalctl -u mc-bot -n 50 --no-pager` 與 `systemctl is-active mc-bot mc-server`。bot log 應定期輸出座標、血量、飢餓、遊戲時間、目前目標與背包摘要，判斷進度以 log 證據為準，不要捏造。

## 生存遊玩

- bot 要長期自主運作，不是一次性 session。行為迴圈依進程推進，採集木頭與基礎材料、合成木板木棍工作台與木製工具、找食物、建庇護所、工具升級、探索與挖礦。

- 保命優先。天黑前要有庇護或挖洞躲藏，血量低避戰，飢餓低先找食物。不要用 creative 或作弊指令改進度。

- 每個行為都要有逾時與錯誤處理。卡住就重試或換目標，死亡重生後繼續，斷線交給 systemd 重啟。避免無意義原地打轉與重複失敗同一個目標。

- 採集時走到目標方塊旁、看著方塊再挖掘，挖掘後確認掉落物進背包。合成後確認背包物品變化，失敗就記錄原因並換路徑。

- 用 Voyager 的技能庫方法累積能力。把驗證成功的行為整理成可重用函式，記錄前置條件與驗證方式，更新到這個 skill 或 bot 的行為模組，而不是安裝來路不明的第三方 skill 或 MCP。

- 外部 Minecraft MCP 與 skill 幾乎都是 Mineflayer 包裝，核心與現有 stack 相同。若要採用，先審原始碼、固定版本、評估依賴，不要直接執行 npx latest。研究筆記在 `<workspace>/minecraft/...`。

- 可評估的成熟插件有 mineflayer-collectblock、mineflayer-tool、mineflayer-auto-eat、mineflayer-armor-manager、mineflayer-pvp。加插件前先確認版本相容與必要性，一次加一個並驗證。

## 直播視角與流暢度

- 第一人稱靠 viewer 選項 `firstPerson: true`。client 收到帶 pitch 的 position packet 就進第一人稱並停用 OrbitControls，頁面內切不回來，所以切換要在 server 端改 packet 是否帶 pitch，再讓頁面重新載入。

- 視角切換按鈕加在直播頁上，同 port 3007，不開新對外 port。預設第一人稱。切換必須在 client 本機瞬間完成，不 reload、不重連 socket、不重新載入 chunk，兩種視角共用同一份世界資料只換相機控制。靠 reload 切換會重新接收 chunk 並重建 mesh，使用者已明確表示太慢，不要用那種方案。

- 首次載入也要快，靜態資源給長快取，載入中有明確 loading 畫面，不要白屏或半成品地形。

- patch 過的 prismarine-viewer 檔案另外保存在 `/srv/minecraft/bot/viewer-patch/`，附說明記錄改了什麼與 npm 重裝後如何套回。改 node_modules 前先備份原檔。

- 流暢優先、延遲可犧牲。轉頭用分段插值與限速，不要瞬間甩頭。移動時視線平順朝向移動方向或目標，挖掘與互動時看著目標，避免長時間盯著地面或天空。

- viewDistance 影響觀眾端渲染負擔與區塊載入卡頓，寧可適度縮小換幀率。確認 socket.io 走 websocket 而非 polling，被降級時在不改 Cloudflare 與防火牆的前提下找原因。

- 畫面可以故意緩衝零點幾秒做插值，把網路抖動抹平。瓶頸判斷分開看觀眾裝置 WebGL 渲染、網路抖動、區塊載入與 bot 轉頭方式，回報時說明實際調整了什麼。

- 直播頁要有 HUD 疊加，底部 9 格快捷欄含物品圖示、數量與選中格高亮，加上血量、飢餓、經驗條、中央準星與目前目標小字。資料由 bot 經同 port 3007 的 socket 事件或 status 端點送出，物品圖示優先用 viewer 已有的 1.21.4 textures，找不到就用名稱文字 fallback，不要破圖。

- 觀看體驗是最高優先，延遲不限。client 端用位置與視角插值緩衝換連續平滑，延遲 300 到 1000ms 可接受。需要時重建 viewer client bundle 或寫自訂前端，保留 socket 協定相容並備份原檔。視角切換能做到每位觀眾本機切換就優先這樣做。

- 第一人稱沒有手部模型，鏡頭在眼睛高度跟著 yaw 與 pitch。跟使用者說明限制時講清楚，不要過度承諾沉浸感。

## 操作連貫性

- 先讀 `references/playbook.md`，裡面整理了 Voyager 技能庫方法、生存反射層、開局關鍵路徑與連貫性規則。外部 skill 與記憶導入方法與知識，第三方程式碼先審查固定版本。

- 同一時間只有一個主任務。做完、明確失敗或緊急事件才切換，目標切換要有遲滯與 log 原因，不要每幾秒換目標或原地宣布探索完成。

- 反射層與規劃層分離。自動進食、戰鬥或逃跑、夜晚躲藏是反射，緊急結束後回到原任務。規劃層依開局關鍵路徑推進，床、石工具、食物優先，先經濟後建築。

- 動作順序固定，看向目標、移動到距離內、裝備正確工具、執行、驗證、撿拾。採集與合成鏈連續做完，不要挖一格就換事做。

- 長期記憶記錄基地、床、箱子位置、已完成與失敗任務、技能庫函式的前置條件與驗證方式。重啟後先恢復上下文。

## 不用永久 token 守衛（2026-12-14 使用者指示）

- 目標：Minecraft 開發/遊戲只用免費週額度，不動用額外（永久）token。重工作（開發子 agent、主動審計、攻略搜尋、空間刷新、完整規劃輪）開始前先跑 `<workspace>/minecraft/...`（查 subscription-status、快取 10 分鐘、查詢本身不燒 token）。
- **永久取消省電與 90% 保護（2026-12-14 使用者定案「以後都先不要有省電」「不用啟動保護」「那個省token的agent 請停止任務，直到我下次說需要才開啟」「用完再通知我就好」，不自動恢復）**：永遠 `normal`，不降頻、不暫停審計/攻略/規劃。只在免費額度用完（100% 或額外 token 開始）時一次性通知使用者；90%/95%/96% 等中途百分比一律不通知（guard pending 寫 `.token-notice-state.json`，回報後 `--ack-notice`）。
- 喚醒層已接線：mc-planner-wake 每5秒分級喚醒（urgent 15s/light 60s/低水位90s/週期180s）。排程提示開頭跑 guard 只為用完通知，不依百分比縮減或結束工作。
- 誠實限制：守衛只能減少喚醒與工作量，無法在平台層硬性封鎖永久 token；主對話與使用者即時指示不在守衛範圍。額度重置後 guard 自動回 normal。

## 回報

- 回報遊玩進度時給證據，座標、血量、飢餓、背包物品、目前目標與 log 摘錄。分清楚已驗證、進行中與未確認。
- 驗證直播或任何網站畫面時，必須實際截圖並親眼看圖影內容，必要時連續截圖或錄影看流暢度。HTTP 200、DOM 或 log 不能證明畫面正常，全黑畫面就是這樣漏掉的。
- 直播同時在線人數要設上限，避免超過每月 10TB 出站流量。滿員顯示友善提示並自動重試，閒置釋放名額，記錄流量用量，接近額度自動降級。

- 使用者想看的是順利遊玩的第一人稱畫面。部署或切換後請使用者重新整理直播頁確認，並說明現在 bot 在做什麼。

- 不要使用使用者的 Minecraft 或 Microsoft 帳號、密碼或驗證碼。bot 在離線模式本機伺服器遊玩，不需要使用者帳號。

- **夜晚風險定義 NIGHT_RISK_V1（2026-12-14 使用者：會生怪才有風險）**：不以黃昏時鐘一刀切。地表敵對首刷晴 tod13188、雨12969、雷雨12648，末刷晴22812/雨23031/雷雨23352；黃昏光照安全可續作，只依回床/庇護距離+封洞預留 lead（`state.nightRisk.level=dusk/return/spawn/hostile`、`secondsToSpawn`、`leadSeconds`）。地下/陰影方塊光=0 且內部光<=7 白天也算刷怪風險，火把方塊光>0 腳下不刷；附近敵對<=16、低血提前。真正刷怪黑暗才依 tier：有床先睡、tier2 照明基地工作、tier3 有限夜行、不足封洞。
