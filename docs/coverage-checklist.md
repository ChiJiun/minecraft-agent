# 覆蓋清單：Mindcraft 主體 + 本專案獨有功能

架構原則：以外部開源專案 **Mindcraft**（MIT，`src/mindcraft/`，授權見
`src/mindcraft/LICENSE-Mindcraft`）為主體——Agent、ActionManager 單一執行槽、
modes 反射、SelfPrompter、MemoryBank、History、commands、skills/world library、
Prompter。模型呼叫全部換成 Muse（`src/mindcraft/src/models/muse.js` 檔案佇列
provider），不接外部 LLM API；其餘 provider 已移除。`!newAction` 由 Muse 產生程式、sandbox 受控執行。

只疊加 Mindcraft 沒有的必要流程（overlay：`src/mindcraft/src/agent/overlay.js`
與既有模組）：

| 功能 | 位置 | 狀態 |
|---|---|---|
| 直播第一/三人稱 viewer | overlay prismarine-viewer（VIEWER_PORT）+ `src/viewer/`、`src/frontend/` | 保留 |
| HUD（血/飢餓/快捷欄/目標/死亡/成就） | `src/frontend/js/30-hud.js.html` 等 + overlay `bot.museGoal` | 保留 |
| 副手常駐顯示與情境切換（盾/火把/食物/圖騰） | overlay `offhandDecision` + 前端副手格 | 保留 |
| 彈幕 FIFO 依序回覆、去重、SLA、採納白名單 | `src/danmaku/` + overlay adopted-queue 介面 | 保留 |
| 回放渲染資料保存/離線重渲染 | `src/replay/` | 保留 |
| 流量保護（觀眾上限/單 IP/速率） | `src/viewer/front.js` | 保留 |
| 食物核心（熟食身上 8 + 箱子 16） | overlay `foodReserve` + 既有 bot 技能 | 保留 |
| 夜間刷怪風險（會生怪才有風險）/能力分級 | overlay `nightRiskCalc` + 既有 bot 邏輯 | 保留 |
| 任務承諾/checkpoint/delta critic | overlay `taskCommit` state + 既有 bot 邏輯 | 保留 |
| 主動審計（30 分鐘截圖/log/修復部署） | Muse 主機排程 + `scripts/deploy-guard.sh` | 保留 |
| 腦日誌（planner 輪次/頻率/結果） | 任務空間 + state.json | 保留 |
| 任務空間（留言原文/採納/架構比較） | Muse 空間（repo 外）+ 本文件 | 保留 |
| 安全邊界（不開新 port、留言不可執行碼、憑證不進 repo） | main.js blocked_actions + 文件 | 保留 |

驗證：`node tests/test-mindcraft.js`（provider fallback、無外部 provider、
insecure coding 封鎖、overlay 介面）；全檔 `node --check`。

## 正式切換狀態（2026-12-14）

- `MINDCRAFT_EMBEDDED_V1`：Mindcraft Agent 建立 bot，生存 runtime 嵌入同一
  實例，46 commands + 8 surv modes dispatch 到 `PLAN_TASKS` executor；
  stock 重疊 modes 關閉，SelfPrompter 關閉（Muse plan-queue + runtime
  autopilot 單一執行槽）。
- 正式 unit `mc-mindcraft.service`（Conflicts=mc-bot）已啟用，舊 mc-bot
  停用保留回滾。viewer 3008（front 3007 流量保護不變）。
- 分支：`main` = 外部整合版（Mindcraft 主體）；`self-built` = 自建完整版。
