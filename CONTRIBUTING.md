# Contributing / 參與整合

歡迎協助把 minecraft-agent 的自建生存技能、知識庫、planner、審計、彈幕與 viewer 完整整合到 Mindcraft 主體。先讀 [README.md](README.md)、[ARCHITECTURE.md](ARCHITECTURE.md)、[ROADMAP.md](ROADMAP.md) 與 [docs/coverage-checklist.md](docs/coverage-checklist.md)。

## 分支

| 分支 | 用途 | 規則 |
|---|---|---|
| `main` | 外部專案整合版 | 以 Mindcraft 為主體，模型呼叫換成 Muse，再疊加本專案必要流程；這是對外主要版本。 |
| `self-built` | 自建完整版 | 保存完整自建技能、知識／記憶、planner、審計、彈幕、viewer 與部署文件，供對照、搬移與他人參與整合。 |

改 Mindcraft 主體或把自建模組接進主體的 PR，目標選 `main`；補齊／修正自建完整版的 PR，目標選 `self-built`。自建模組經測試與實機／直播驗證後，逐模組搬到 `main`，不要把 `self-built` 整包覆蓋 `main`。

## 開始前

1. 在 issue 留言認領，避免多人重複做同一模組；沒有 issue 時先用 Integration task 模板開一張。
2. 說明要搬移或修改的模組、來源檔案、目標檔案與驗收方式。
3. 外部程式碼先確認授權：MIT／ISC 等可相容授權須保留聲明並更新 `THIRD_PARTY_NOTICES.md`；無授權專案只能 clean-room 重寫概念，不得複製程式碼。
4. 模型呼叫維持 Muse adapter，不新增外部 LLM API key 或付費服務依賴。
5. 不得提交 token、密碼、session、帳號快取、世界存檔、真實主機 IP／hostname、SSH key 路徑、家人或其他私人服務資訊；設定一律用 `.env.example` 的 placeholder。

## 本機開發

需求 Node.js ≥ 18（建議 20 LTS）與自架 Paper 1.21.4 測試伺服器。複製與部署方式見 [docs/replication.md](docs/replication.md)。

```bash
git clone https://github.com/ChiJiun/minecraft-agent.git
cd minecraft-agent
git switch main          # 外部專案整合版；自建完整版改 switch self-built
npm install
cp .env.example .env
npm test
```

只連自己擁有或明確允許 bot 的伺服器。連 online-mode 伺服器須使用自己的合法 Minecraft 帳號；不要把憑證快取提交到 repo。

## 整合原則

- 以 Mindcraft 為主體：Agent、ActionManager、modes、SelfPrompter、MemoryBank、commands、skills。
- 自建功能以 overlay／mode／command 接入，不另建平行任務狀態機；同一時間只有一個 active task。
- 保留既有優點：任務承諾與 delta 驗證、食物核心、夜間刷怪風險、副手情境切換、彈幕 FIFO、viewer/HUD、回放、流量保護、主動審計。
- 每個技能要寫前置條件、成功判定、失敗分類、重試上限與中斷後恢復方式；禁止只靠 log 文字宣稱成功。
- 反射層只處理即時保命；planner 只做非即時規劃與失敗歸因。緊急中斷後要能恢復原小目標。
- viewer 變更須附桌面與手機截圖；bot 行為變更須附測試或 log 證據，並區分已驗證、待自然驗證、未完成。

## PR 檢查

- PR 目標分支正確，描述包含問題、做法、影響模組與驗證證據。
- `npm test` 通過；新增技能同時新增或更新測試。
- `node --check` 檢查修改過的 JavaScript；Python／shell 變更做對應語法檢查。
- diff 已檢查無秘密、主機資訊、世界存檔與 runtime 狀態。
- 第三方程式碼已更新授權聲明；文件與 roadmap 狀態同步更新。
- 不把未驗證的整合宣稱為完成；待自然觸發的行為明確列出。

## Good first issue

標有 `good first issue` 的工作應範圍小、檔案明確、驗收可自動化，適合第一次貢獻。範例與挑選方式見 [ROADMAP.md](ROADMAP.md#good-first-issues)。認領時在 issue 留言，PR 連結該 issue；若卡住，先回報已嘗試方法與錯誤訊息，不要改用未授權程式碼或外部 API 繞過。
