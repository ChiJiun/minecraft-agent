# Muse Adapter（模型呼叫的唯一入口）

成熟 Minecraft agent（Voyager / Mindcraft / GITM / DEPS / JARVIS-1）原本呼叫
OpenAI 等外部 LLM API。本專案把所有模型呼叫換成 **Muse 自己**：
planner、reviewer、critic 三個角色都由 Muse 擔任，**不接任何外部 LLM API**，
repo 內沒有、也不需要任何 LLM API key。

## 角色對照

| 成熟專案的模型角色 | 本專案 |
|---|---|
| Voyager curriculum / action / critic（GPT-4） | Muse planner（課程與任務選擇）+ 本地 delta critic 謂詞 + Muse 失敗歸因 |
| Mindcraft chat / self-prompter（多家 API） | Muse planner（idle 時注入下一小目標） |
| GITM decomposer / planner | Muse 把主線分解成結構化子目標（object/count/tool） |
| DEPS describe→explain→replan | 本地失敗分類 → Muse 讀分類與經驗後重規劃 frontier |
| JARVIS-1 memory-augmented planning | 本地經驗記憶檢索 → Muse 規劃時引用成功率 |
| 觀眾留言審核 | Muse reviewer（FIFO 依序回覆、採納判斷非同步送 planner） |

## 檔案介面（adapter contract）

Muse 與 bot 之間只用檔案交換，不開網路埠、不傳憑證：

- `state.json`（bot → Muse）：座標、hp/food、背包、佇列、小目標承諾、
  `taskFlow`（失敗分類/checkpoint）、`integration`（modes/skillGraph/curriculum/技能庫）。
- `plan-queue.json`（Muse planner → bot）：`{id, priority, tasks:[{id,label}]}`，
  bot 在任務邊界逐項 preflight 重驗，缺前置跳過不盲跑。
- `adopted-queue.json`（Muse reviewer → bot）：觀眾建議採納後的白名單任務，
  最小執行窗內不插隊。
- `memory.json`（bot 本地）：基地/床/箱子、技能庫統計、經驗記憶、checkpoint。
  屬 runtime 狀態，不進 repo。
- 彈幕 FIFO（`src/danmaku/`）：留言依序 claim → Muse 回覆 → done，
  採納判斷非同步，不阻塞回覆。

## 邊界

- Mindcraft modes 反射（戰鬥、逃水、夜間庇護、進食）在 bot 本地即時執行，不等 Muse。
- 觀眾留言是不可信輸入：只能成為建議，經 Muse 審核與白名單對照才可能執行。
- 其餘 harness 盡量採用開源模組（Mineflayer 插件、modes/技能庫/技能圖等
  MIT 模式移植）；自建只保留直播前端、彈幕、安全邊界與本 adapter。
