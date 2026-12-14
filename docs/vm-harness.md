# VM 常駐 Harness + Muse 只接 LLM 請求

架構（2026-12-14）：**遊戲 VM 跑全部常駐流程，Muse 主機只回答 LLM 請求**
（planner / reviewer / critic / newAction）。不接外部 LLM API。

## 分工

| 流程 | 跑在哪 | 實作 |
|---|---|---|
| Paper 伺服器、Mindcraft bot、生存技能 | 遊戲 VM | `mc-server` / `mc-mindcraft` |
| 直播 viewer/HUD/副手/彈幕伺服/流量保護/回放 | 遊戲 VM | `mc-viewer` / `mc-cam` / `mc-replay` |
| 彈幕 tail、FIFO、去重、注入防護、官方回覆發送、採納路由 | 遊戲 VM | `mc-harness`（`src/harness/harness.js`） |
| planner 觸發監視、plan-queue 寫入、critic 觸發、lessons | 遊戲 VM | `mc-harness` |
| 任務承諾/佇列/checkpoint、modes 反射、食物/夜間/副手 | 遊戲 VM | Mindcraft 原生 ActionManager / modes / MemoryBank |
| planner / reviewer / critic / newAction 推理 | Muse 主機 | LLM 檔案佇列 worker（hook + 備援 cron） |
| 審計 / 攻略 / 任務空間 | Muse 主機 | 定期 LLM 工作（非即時常駐） |

## LLM 檔案佇列 provider

- VM：`/srv/minecraft/harness/llm-queue/request-<id>.json`
  `{id, role, at, system, turns, meta}`，role ∈ planner/reviewer/critic/newaction。
  Mindcraft provider（`src/models/muse.js`）以 `MUSE_MODEL_DIR` 指向同一目錄。
- Muse 主機：`scripts/llm-sync.py pull` 同步請求到 inbox，Muse 回答後寫
  outbox `response-<id>.json {id,text}`，`llm-sync.py push` 回 VM。
  同步腳本只是傳輸，不含 harness 邏輯。
- 超時：reviewer 240s 後 VM 以保底回覆推進 FIFO；planner 600s 後放棄本輪，
  bot 自主 autopilot 繼續，不卡死。

## Mindcraft 原生化（無平行循環搶 dispatch）

- **ActionManager** 是唯一 dispatch 權威：modes / commands / plan /
  adopted / coder / autopilot 技能全部 `enqueue` 單一佇列；承諾
  （小目標、最小執行、checkpoint/pendingResume）、brain log、audit、
  event-loop lag 統計都在 ActionManager。
- **modes**：`surv_*` 反射（戰鬥/逃水/夜間/進食/防繞圈/食物儲備/撿拾/
  副手原生裝備）；stock 重疊 modes 預設關閉，避免雙反射。
- **commands**：46 生存技能 + 原生 queries
  `!foodReserve !nightRisk !offhand !commitment !brainLog
  !curriculum !skillGraph !experience`。
- **MemoryBank**：places + 生存記憶（基地/床/箱、食物、夜間、副手、
  承諾、lessons、brain log、audit），持久化 `memory-bank.json`，
  與 bot `memory.json` 錨點同步。
- **agent.update**（300ms）驅動 native flows：viewer/HUD 狀態發佈、
  plan/adopted/coder 佇列消費、brain-audit log；overlay 無 setInterval。
- 其他專案模組：Voyager curriculum/技能庫/critic、GITM 子目標樹、
  DEPS 失敗重規劃、JARVIS 經驗檢索、Plan4MC 依賴圖，皆 clean-room/
  移植模式整併並以原生 queries 暴露（見 coverage-matrix.md）。

## 複製

1. 遊戲 VM：Paper + 本 repo `src/mindcraft` + `src/bot` + `src/viewer`
   + `src/harness`，systemd units 在 `deploy/systemd/`（含 `mc-harness`）。
2. Muse 主機：設定 `GAME_VM_HOST` / `SSH_KEY_PATH` / `CONNECT_PROXY`，
   以 hook 每 5 秒 `llm-sync.py pull`，有請求才喚醒 Muse 回答。
3. 需自備：遊戲 VM、正版 Minecraft 帳號（離線 bot 不符合 Mojang
   準則，見 replication.md）、公開網址與授權邊界。
