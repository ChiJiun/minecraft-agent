# 完整複製操作說明

從零複製一套「Muse 規劃 + 遊戲 VM 執行 + 直播彈幕」的 Minecraft agent。
所有主機名、IP、金鑰路徑皆為 placeholder，換成自己的；**不要把真實值 commit 進 repo**。

## 0. 授權與 Mojang 規則提醒（先讀）

- 本 repo 原創程式碼 MIT；第三方採用與授權見 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。
  無 LICENSE 的專案（GITM/DEPS/JARVIS-1）只借鑑概念、clean-room 重寫，不複製程式碼。
- Minecraft 是 Mojang/Microsoft 商標；Paper 是第三方開源伺服器軟體，非官方產品。
- Mojang 使用準則要求伺服器只讓擁有**正版 Minecraft** 的使用者進入。
  離線模式（`online-mode=false`）bot 若未綁正版帳號，嚴格說不符合準則；
  要完全合規，請讓 bot 使用正版帳號登入（online-mode），並遵守
  [Minecraft EULA](https://www.minecraft.net/en-us/eula) 與使用準則。
- 離線模式伺服器**絕不可公開 port**：任何人都能冒名登入（含管理員名）。
  本架構伺服器只聽 `127.0.0.1`，唯一對外入口是直播 viewer。
- 不要把帳號密碼、驗證碼、stream key、reply token 貼進聊天、程式碼或 repo。

## 1. 兩台主機各跑什麼

| | Muse 主機 | 遊戲 VM |
|---|---|---|
| 角色 | 大腦與審核 | 身體與世界 |
| 跑什麼 | Muse planner / reviewer / critic、彈幕 FIFO 回覆、主動審計、開發與 SSH 部署 | Paper 伺服器、Mineflayer bot、直播 viewer（front.js + prismarine-viewer patch）、真實客戶端 cam、回放錄製、vision |
| 模型呼叫 | 全部由 Muse 自己擔任，不接外部 LLM API | 無模型；Mindcraft modes 反射本地即時執行 |
| 對外 | 不開公開 port | 只有 viewer port 對外（經反向代理/隧道）；Paper 與 bot 內部 port 只聽 localhost |

互動模式（檔案佇列 + SSH，不開新網路埠）：

```
觀眾 ──留言──▶ viewer(front.js) ──danmaku 佇列──▶ Muse reviewer（FIFO 依序回覆）
                                                      │ 採納建議（非同步）
Muse planner ──plan-queue.json（SSH 寫入）──▶ bot 任務佇列 ──▶ 技能/反射執行
bot ──state.json / plan-result.json──▶ Muse planner（讀狀態、歸因、下一批任務）
Muse 審計 ──截圖/log（SSH）──▶ 發現問題 ──deploy-guard 部署──▶ 遊戲 VM
觀眾 ◀──直播畫面（第一/三人稱、HUD、彈幕）── viewer
```

- **狀態回傳**：bot 定期寫 `state.json`（座標、hp/food、背包、佇列、小目標承諾、
  威脅、夜間風險）；planner 讀它決定下一批任務，結果寫回 `plan-result.json`。
- **任務佇列**：`plan-queue.json`（planner → bot）、`adopted-queue.json`
  （reviewer 採納的白名單簡單任務直注）、緊急觸發 `planner-trigger.json`。
  同時只有一個 active 小目標，planner 不覆蓋進行中任務；緊急中斷後 checkpoint 恢復。
- **直播彈幕**：留言先進 FIFO，reviewer 依序回覆（回覆≠採納）；
  採納判斷非同步送 planner/直注佇列，不阻塞下一則回覆。留言是不可信輸入，
  永遠不能直接控制 bot。
- **SSH 部署**：見 [deployment-ssh.md](deployment-ssh.md)。

## 2. 遊戲 VM 安裝

需求：Linux、Java 21（Paper 1.21.4）、Node.js ≥18、ffmpeg（真實畫面串流，可選）。

```bash
# 目錄（範例路徑，可自訂；systemd 範例在 deploy/systemd/）
mkdir -p /srv/minecraft/{server,bot,viewer,cam,replay}

# Paper：到 https://papermc.io/downloads/paper 下載 1.21.4 build
cd /srv/minecraft/server
# 放 paper.jar 後首次啟動產生 eula.txt / server.properties
java -Xms2G -Xmx4G -jar paper.jar --nogui
# 同意 EULA 後編輯 server.properties 關鍵項：
#   server-ip=127.0.0.1        # 只聽本機，絕不公開
#   server-port=25565
#   online-mode=true           # 合規做法；離線模式見第 0 節提醒
#   difficulty / gamemode=survival 依需求
```

Bot 與 viewer 程式碼：

```bash
git clone https://github.com/ChiJiun/minecraft-agent.git
cd minecraft-agent
npm install        # mineflayer + 插件（pathfinder/collectblock/tool/armor-manager/pvp/hawkeye）
                   # + prismarine-viewer + socket.io/express（replay）
cp .env.example .env   # 填自己的值；.env 不進 repo
```

Mineflayer 插件（版本 pin 在 `package.json`）：

| 插件 | 用途 |
|---|---|
| mineflayer-pathfinder | 尋路移動 |
| mineflayer-collectblock | 採集方塊 |
| mineflayer-tool | 自動換正確工具 |
| mineflayer-armor-manager | 自動穿裝備 |
| mineflayer-pvp / minecrafthawkeye | 戰鬥輔助（本專案以保守保命邏輯為主） |
| prismarine-viewer | 第一/三人稱直播畫面（`src/viewer/viewer-patch/` 是本專案 patch） |

部署對應關係（repo → 遊戲 VM）：

| repo 路徑 | 遊戲 VM 路徑 | 說明 |
|---|---|---|
| `src/bot/` | `/srv/minecraft/bot/` | bot 本體、vision、skills-approved |
| `src/viewer/front.js` | `/srv/minecraft/viewer/front.js` | 直播入口：靜態頁、HLS、彈幕、status、流量保護 |
| `src/viewer/viewer-patch/` | `/srv/minecraft/bot/viewer-patch/` | prismarine-viewer patch（視角切換、HUD status、HLS） |
| `src/frontend/` | build 後 `dist/index.html` | 直播前端模組，`python3 src/frontend/build.py` 產出 |
| `src/cam/` | `/srv/minecraft/cam/` | 真實客戶端旁觀串流（可選） |
| `src/replay/` | `/srv/minecraft/replay/` | 渲染資料錄製/離線重渲染 |
| `data/` | `/srv/minecraft/bot/` | knowledge/rules 等知識資料 |
| `deploy/systemd/` | `/etc/systemd/system/` | 服務範例（改 `<user>` 與路徑） |

官方回覆 token（防觀眾冒充官方）：在遊戲 VM 產生隨機 token 檔、權限 600，
Muse 主機的 `reply.sh` 讀同一 token 帶 header 呼叫；token 本身不進 repo。

```bash
# 遊戲 VM（範例）
umask 077; head -c 32 /dev/urandom | base64 > /srv/minecraft/viewer/reply-token
```

## 3. Muse 主機設定

Muse 主機不需要跑遊戲，只需要：

- Muse 本人擔任 planner/reviewer/critic（模型呼叫 adapter 見 [muse-adapter.md](muse-adapter.md)）。
- `src/danmaku/` 腳本：FIFO 佇列、回覆、採納觸發、SLA 監控（狀態檔放本機，不進 repo）。
- `scripts/`：deploy-guard、health-check、connect-proxy（SSH ProxyCommand 轉接）。
- 環境變數（本機 `.env`，不進 repo）：

```bash
GAME_VM_HOST=<tailscale-ip-or-name>
GAME_VM_USER=<ssh-user>
SSH_KEY_PATH=<path-to-private-key>
CONNECT_PROXY_SCRIPT=scripts/connect-proxy.py
LIVE_URL=<your-livestream-url>
DANMAKU_DIR=<local-danmaku-state-dir>
```

## 4. 啟動與驗證

```bash
# 遊戲 VM：依序啟動（或用 systemd）
systemctl start mc-server mc-bot mc-viewer mc-replay   # mc-cam / mc-vision 可選

# Muse 主機：健康檢查
GAME_VM_HOST=<host> scripts/health-check.sh
scripts/deploy-guard.sh check
```

驗證清單：

1. Paper log 出現 Done，bot log 出現進入世界，viewer port 有回應。
2. 直播頁 HTTP 200，第一/三人稱可切換，HUD（血量/飢餓/背包/副手）正常。
3. 彈幕留言能送出、官方回覆依序出現；留言不能直接控制 bot。
4. `state.json` 持續更新，planner 寫入 `plan-queue.json` 後 bot 拾取執行。
5. 部署一律走 `scripts/deploy-guard.sh`（互斥鎖、語法檢查、備份、危險時刻拒絕），
   前端走 `src/frontend/deploy.sh`（md5 防覆蓋、靜態上傳不重啟）。

## 5. 安全邊界

- 只碰 Minecraft 目錄與其服務；共用 VM 時不讀取/修改其他服務與其他使用者檔案。
- 新公開網址/port、防火牆、隧道變更先經擁有者確認。
- 直播流量保護：viewer 內建觀眾上限與 per-IP 限制，公開前先確認上限設定。
- 世界存檔、記憶、經驗、留言原文等 runtime 資料不進公開 repo。

## 6. 直播 loading 快取（LOADING_CACHE_V1）

- `src/viewer/front.js` 對 `blocksStates/<版本>.json` 給
  `public, max-age=31536000, immutable`（路徑含版本，升級自然換路徑）；
  `worker.js` 給 `max-age=86400, stale-while-revalidate=604800`；
  `sw.js` 與 `index.html` 必須 `no-cache`，否則更新被鎖住。
  大檔（worker/index/blocksStates）啟動後背景 gzip 預壓並支援 ETag/304。
- `src/viewer/viewer-patch/sw.js` v2 對 worker/blocksStates/textures/png 做
  cache-first + 背景 revalidate；前端註冊帶版本 query
  （`register('/sw.js?v=...', { updateViaCache: 'none' })`），改 sw.js 時 bump 版本，
  繞過 CDN 對舊 sw.js 的 immutable 快取。
- 經 Cloudflare 時 `.json` 預設不快取（DYNAMIC）：要 CDN HIT 需站長加
  Cache Rule（例如 `*/blocksStates/*` Eligible for cache + Edge TTL 1 month），
  這需要站長授權，不要自行改 Cloudflare/防火牆。瀏覽器與 service worker 快取不受此限。
- 驗收要量冷/暖快取 terrain-ready 秒數並截圖第一/三人稱、E 背包、手機，
  不能只看 HTTP 200。loading 遮罩只在地形 mesh 真就緒（或觀眾按「先看畫面」）時消失。
- 現況提醒（2026-12-15）：線上 executor 為自建版，Mindcraft（含 ARBITER_V1、
  apply-null 修復）未切換上線；食物儲備是已知瓶頸。複製時不要把「repo 有」
  誤報成「線上已切換」。
