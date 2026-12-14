# Muse Minecraft 直播前端（模組化 + 版控）

線上 `index.html` 原本是 144KB 單檔巨石，多 agent 直接改檔互相覆蓋（成就面板曾被蓋掉）。
現在拆成 21 個模組片段，build 串回單檔部署，服務方式與執行行為完全不變。

## 模組地圖（src/，依 MANIFEST.txt 順序串接）

| 模組 | 內容 |
|---|---|
| `00-head.html` | doctype/head |
| `styles/10-base.css.html` | 基礎 HUD/背包/版面樣式 |
| `20-body-ui.html` | body UI 元素（loading、按鈕、HUD、背包骨架） |
| `js/10-view-loading.js.html` | 視角切換、loading 遮罩 |
| `js/20-icons.js.html` | 圖示對照表與解析（1384 物品） |
| `js/30-hud.js.html` | hotbar、血量飢餓、手持、狀態、疾跑 FOV |
| `js/40-inventory.js.html` | E 背包介面 |
| `js/50-info-keys.js.html` | F5/Tab/F3/數字鍵唯讀操作 |
| `js/60-reconnect.js.html` | 斷線重連、滿員、閒置釋放 |
| `js/70-fidelity-steve.js.html` | 原版還原層：天空/光照/粒子/Steve 骨骼/背包預覽 |
| `styles/20-advancements.css.html` + `js/80-advancements.js.html` | 成就面板 |
| `styles/30-layout-v2.css.html`、`styles/40-layout-v3.css.html` | 版面（標題置頂、資訊格、按鈕） |
| `js/85-stat-chip.js.html` | 人數晶片 |
| `js/90-mode-switch.js.html` | 真實/絲滑雙模式切換 |
| `styles/50-danmaku.css.html` + `js/95-danmaku.js.html` | 彈幕與留言欄 |
| `styles/60-ui-toggle.css.html` + `js/96-ui-toggle.js.html` | UI 總開關（👁/H） |
| `styles/70-chip-fix.css.html` | 人數晶片不被留言欄遮擋 |

片段是 exact slices（含各自 `<style>`/`<script>` 標籤；主 script 的開標籤在
`js/10-view-loading`、閉標籤在 `js/60-reconnect`），串接結果與拆分前 byte-identical。

## 改版流程（所有 agent 一律走這條，不要直接改線上檔）

1. `git pull`（本機 repo）→ 改對應模組檔（只改需要的模組）。
2. `python3 build.py` 產出 `dist/index.html`。
3. `./deploy.sh`：部署前比對遠端 md5 與 `DEPLOYED_HASH`，不一致就拒絕（有人繞過版控改了線上檔），
   一致才備份舊版、靜態上傳到 public 與 viewer-patch 兩處（不重啟 mc-bot）、驗證 md5、更新 `DEPLOYED_HASH`。
4. 截圖驗證桌面+手機後 `git add -A && git commit`（含 DEPLOYED_HASH）。

## 有人繞過版控改了線上檔時

`./deploy.sh sync` 拉回線上版 → `python3 split.py` 重新拆分（結構大改需先更新 split.py 的 SEGMENTS）
→ `git diff` 檢查 → commit → 再走正常流程。不要硬蓋回去。

## 邊界

只部署到 `/srv/minecraft` 底下兩個 index.html 路徑，port 3007 不變，不開新 port，
不重啟 mc-bot/mc-server。bot.js 不在本 repo（見 pending-changes 與 deploy-guard bot 流程）。
