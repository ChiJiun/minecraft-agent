# Roadmap / 整合待辦

## 分支定位

- `main`：**外部專案整合版**。以 Mindcraft 為主體，模型呼叫換成 Muse，疊加直播、彈幕、安全、食物、夜間、副手、回放等必要流程。
- `self-built`：**自建完整版**。完整保存自建技能、知識／記憶、planner、審計、彈幕、viewer、部署與架構文件，作為搬移來源與對照版本。

整合方向是把 `self-built` 的自建模組逐項接成 `main` 的 Mindcraft modes／commands／overlay，驗證後保留；不是整包覆蓋。參與方式見 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 已完成

- [x] Mindcraft vendored 為主體，保留 MIT 授權；外部 LLM provider 移除，改 Muse 檔案佇列 provider。
- [x] `!newAction` 任意寫碼停用；不接外部 LLM API。
- [x] 自建 bot、viewer、frontend、danmaku、cam、replay、scripts、data 與部署文件公開版整理。
- [x] 任務承諾、delta critic、checkpoint、失敗分類、經驗記憶、preflight 與 skill graph 概念整合。
- [x] 食物核心（熟食身上 8＋箱子 16）、夜間刷怪風險、副手情境切換、彈幕 FIFO、流量保護與回放保存。
- [x] 架構比較、覆蓋矩陣、複製指南與 SSH 部署說明（placeholder，無私人主機資訊）。

## 進行中：自建技能接進 Mindcraft 主體

- [ ] 生存 commands／modes 全覆蓋盤點：採集、合成、食物、封洞、逃水、戰鬥、挖礦、儲存、建造。
- [ ] 每個技能補前置條件、成功 delta、失敗分類、重試上限、checkpoint 恢復與自動測試。
- [ ] planner 佇列與 Mindcraft SelfPrompter／ActionManager 對齊，確保單一 active task、不覆蓋小目標。
- [ ] 彈幕採納白名單與 Mindcraft commands 對齊，維持 FIFO、去重、SLA 與安全閘。
- [ ] viewer/HUD 狀態來源統一，避免自建 bot 與 Mindcraft overlay 欄位漂移。
- [ ] 短暫切換到 Mindcraft 主體實機驗證：登入、移動、採集、夜間、彈幕、HUD、重連；失敗可回滾自建版。
- [ ] 切換驗證通過後，`main` 標記為正式整合版，`self-built` 繼續保存自建完整版。

## 生存與主線待驗證

- [ ] 熟食實際收入與儲備：身上 8、箱子 16，含狩獵／烹飪／農場／釣魚自然驗證。
- [ ] 床、小型基地、箱子儲存與死亡恢復包實際建成並截圖驗證。
- [ ] 鐵盾重製與鐵甲全套、鐵鎬、附魔路線。
- [ ] 夜間能力分級自然驗證：睡床、照明基地工作、有限夜行、封洞。
- [ ] 副手自然驗證：盾格擋、火把放置、低血進食、圖騰。
- [ ] 戰鬥自然驗證：多怪撤退、苦力怕拉距、骷髏掩體、終界使者逃離。
- [ ] 主線：鐵器 → 鑽石／附魔 → 地獄要塞 → 終界之眼 → 終界龍；全成就為通關後清理。

## Viewer／彈幕／回放

- [ ] viewer 桌面／手機／重連／載入的定期截圖回歸檢查。
- [ ] 彈幕回覆延遲累積新樣本，驗證 p95 目標與品質標記下降。
- [ ] 回放完整播放器：跳轉死亡／成就、匯出、長期保存策略。
- [ ] 流量保護壓測與觀眾上限提示驗證。

## 文件與社群

- [x] CONTRIBUTING、issue／PR 模板、roadmap 與 good first issue 說明。
- [ ] CI：語法檢查、單元測試、秘密掃描、文件連結檢查。
- [ ] 範例設定與最小可跑 demo：Paper＋bot＋viewer，不含私人主機資訊。
- [ ] 模組搬移狀態表自動產生，避免 roadmap 與程式碼漂移。

## Good first issues

`good first issue` 適合第一次貢獻：範圍小、檔案明確、不用碰部署或帳號、驗收可自動化。認領前先在 issue 留言；完成後 PR 連結 issue 並附測試證據。

| 範例 | 範圍 | 驗收 |
|---|---|---|
| 補一個技能的失敗分類測試 | `tests/`＋對應 command | `npm test` 通過，涵蓋缺前置／無進展／危險中斷 |
| 文件連結與 placeholder 檢查 | `README.md`、`docs/` | 無死連結、無真實主機資訊 |
| HUD 欄位缺值 fallback | `src/frontend/` | 桌面／手機截圖，無破圖或溢出 |
| 知識庫條目去重與格式驗證 | `data/knowledge.json`＋測試 | JSON 合法、類別計數正確 |
| 彈幕去重邊界案例 | `src/danmaku/`＋測試 | 相似留言合併、不同語意不誤刪 |
| 範例任務佇列補齊 | `examples/`＋文件 | 範例可被解析，白名單任務名稱正確 |

不適合 good first issue 的工作：切換正式 bot、改部署／防火牆／公開 port、處理帳號憑證、整包搬移未授權外部程式碼、需要私人主機資訊才能驗證的修改。
