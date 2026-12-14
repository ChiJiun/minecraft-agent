# SSH 部署說明（Muse 主機 × 遊戲 VM 分工）

## 分工

| 角色 | 負責 |
|---|---|
| Muse 主機（Muse 所在） | planner / reviewer / critic、彈幕 FIFO、審計、開發與部署指令 |
| 遊戲 VM | Paper 伺服器、Mineflayer bot、直播 viewer、回放錄製 |

遊戲 VM 只跑 Minecraft 相關服務；bot 只連本機伺服器，
直播 viewer 是唯一對外入口，伺服器 port 不對外公開。

## 連線概念（Tailscale + ProxyCommand）

Muse 主機的原始 TCP 對外受限，SSH 經 Tailscale 私有網路通道連到遊戲 VM：
本機小程式把 SSH 流量轉進 Tailscale tunnel，`ProxyCommand` 指定這個轉接程式。

```bash
# placeholder，換成自己的主機與金鑰；不要把真實 IP/主機名/key 路徑 commit 進 repo
ssh -i <SSH_KEY_PATH> \
  -o ProxyCommand="python3 <CONNECT_PROXY_SCRIPT> %h %p" \
  <SSH_USER>@<GAME_VM_TAILSCALE_IP>
```

環境變數（只放本機 `.env`，不進 repo）：

```bash
GAME_VM_HOST=<tailscale-ip-or-name>
GAME_VM_USER=<ssh-user>
SSH_KEY_PATH=<path-to-private-key>
CONNECT_PROXY_SCRIPT=<path-to-proxy-script>
MC_HOST=127.0.0.1
MC_PORT=25565
VIEWER_PORT=3007
```

## 互動模式（狀態回傳 / 任務佇列 / 直播彈幕）

- **規劃**：Muse planner 讀 bot 回傳的 `state.json`（座標、hp/food、背包、佇列、
  小目標承諾、威脅、夜間風險），經 SSH 寫入 `plan-queue.json`；
  bot 拾取執行，結果寫 `plan-result.json`。同時只有一個 active 小目標，
  緊急中斷後 checkpoint 恢復，planner 不覆蓋進行中任務。
- **審計**：Muse 定期經 SSH 讀 log、截圖直播畫面，發現問題就修並部署，
  部署走 deploy-guard（見下），修好就上、不等批次。
- **彈幕**：觀眾留言進 viewer 佇列，Muse reviewer 以 FIFO 依序回覆
  （回覆≠採納）；採納的白名單簡單任務經 `adopted-queue.json` 直注 bot，
  複雜建議非同步送 planner，不阻塞下一則回覆。留言永遠不能直接控制 bot。
- **直播**：viewer 是唯一對外入口（第一/三人稱、HUD、彈幕、流量上限）；
  Paper、bot 內部 port 只聽 localhost，不公開。
- 完整複製步驟見 [replication.md](replication.md)。

## deploy-guard 流程

部署一律走守門腳本，不手打 restart：

1. **互斥鎖**：本機 flock + 遠端 lock，避免多個 agent 同時部署。
2. **語法檢查**：`node --check bot.js` 不過不部署。
3. **備份**：遠端舊版先備份，可回滾。
4. **安全檢查**：bot 低血/戰鬥/水中危險時刻拒絕部署，等安全或明確 force。
5. **冷卻**：一般部署有間隔；緊急修復（死亡迴圈/直播中斷）才用 emergency 理由。
6. **驗證**：部署後等 log 出現進入世界與 viewer port，再確認直播頁 HTTP 200。
7. **靜態檔**：前端只上傳檔案不重啟 bot，用 cache-bust 驗證。

```bash
deploy-guard.sh check                 # 只查狀態
deploy-guard.sh bot                   # 批次部署 bot.js
deploy-guard.sh bot --emergency "理由" # 緊急部署
deploy-guard.sh static <local> <remote-under-bot-dir>
```

## 不公開原則

- 不公開：真實 IP、主機名、SSH key 路徑細節、token、密碼、世界存檔。
- 遊戲 VM 若與家人共用：只碰 Minecraft 目錄與其服務，
  不讀取/修改/重啟其他服務與其他使用者檔案。
- 新的對外網址/port、防火牆或隧道設定變更，先經擁有者確認。
