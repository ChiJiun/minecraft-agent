# Architecture

minecraft-agent 以 Mindcraft 為主體：Mindcraft 的 Agent、ActionManager、modes、SelfPrompter、MemoryBank、commands、skills 即時運行 bot（底層 Mineflayer）；Muse 經 provider 檔案佇列回答非即時規劃（planner/reviewer/critic 皆 Muse）。自建生存優點（食物/夜間/任務承諾/副手/彈幕等）整合進 Mindcraft 原生架構（intent 仲裁、modes、commands），不是外掛一層平行控制迴圈。

```mermaid
flowchart LR
    subgraph L1["Muse planner (provider 佇列)"]
        A[目標樹 / 里程碑]
        B[失敗歸因 DEPS-style]
        C[經驗檢索 JARVIS-style]
    end
    subgraph L2["Mindcraft 主體 (Node.js)"]
        D[mainLoop]
        E[任務佇列]
        F[runSkill 承諾+驗證+熔斷]
        G[modes 反射]
        H[(memory.json)]
    end
    subgraph L3["Mineflayer (Mindcraft 之下)"]
        I[技能原語 Voyager-style]
        J[modes Mindcraft-style]
        K[插件: pathfinder/collectblock/pvp/...]
    end
    A --> E
    B --> E
    H --> C --> A
    D --> E --> F --> I --> K
    G -.搶占.-> F
    J -.自動反射.-> K
    F --> H
```

## 1. Muse planner（非即時）

- **目標樹**：主線是通關（木 → 石 → 鐵 → 鑽石 → 地獄 → 終界），之後是全部進度。里程碑以「前置條件 → 產出」表達，靈感來自 Plan4MC 的 skill dependency graph：能用圖搜尋解決的依賴就不詢問 Muse，省 token 也更穩定。
- **失敗歸因**：任務失敗時先分類（缺前置、目標不存在、路徑失敗、反射中斷、政策延後、部分進度），再決定重試、換策略或排前置任務——DEPS 的 Describe → Explain → Plan → Select 迴圈的 clean-room 實作。
- **經驗記憶**：成功與失敗的（場景摘要＋計畫＋結果）存成可檢索紀錄，規劃時引用相關經驗——JARVIS-1 memory-augmented planning 的 clean-room 實作；GITM 的三層分解（Decomposer → Planner → Interface）與 text memory 同樣只借鑑概念。
- **觀眾留言**：留言先經審核（回覆與採納分離：回覆不代表採納），採納的建議只對應到白名單任務 id 進入佇列，永遠不直接執行任意指令或程式碼。

## 2. Mindcraft 主體（即時）

### mainLoop

唯一的主任務派發者，優先序大致為：

1. 反射檢查（水中逃生、戰鬥、進食）——保命優先
2. 中斷任務恢復（pendingResume）
3. Muse planner 計畫佇列與觀眾採納佇列
4. 夜間政策（回基地、睡覺、夜間室內工作）
5. 自主里程碑分支（依背包與進度推導下一步）

### 任務佇列

| 佇列 | 性質 |
|---|---|
| 預覽佇列（planQueue） | 依狀態同步推導未來數步，僅供顯示；承諾中的任務釘在首位 |
| 規劃佇列 | Muse planner 寫入的任務序列，執行前逐項做 preflight 重驗（前置條件、距離、風險） |
| 採納佇列 | 觀眾建議經審核後對應的白名單任務，去重且限量 |
| 延後清單 | 夜間或政策因素延後的任務，條件滿足後恢復 |

### runSkill：任務承諾與驗證

每個任務都經過同一個邊界：

- **承諾（commitment）**：記錄任務 id、開始時間、最小執行時間、嘗試次數與開始時背包快照；一般任務與觀眾建議不得覆蓋承諾中的任務，只能排隊或等中斷後恢復。
- **驗證（verification）**：以背包增量（delta）與遊戲狀態判定成功，不接受「函式回傳 true」就當成功；瞬間完成且無位移／背包變化視為假成功。
- **熔斷（circuit breaker）**：連續失敗進入冷卻並改走備案，避免在同一個失敗點無限重試。
- **Checkpoint**：中斷（反射、死亡、政策延後）時保存位置、血量、背包快照與失敗分類；恢復前做 preflight，情境已失效（如死亡掉裝）就不盲目重跑。
- **失敗分類**：`missing_precondition`、`transient_target_missing`、`transient_path_or_target_moved`、`interrupted_reflex`、`policy_deferred`、`partial_progress`、`unsafe_context`、`failed_retryable`。政策延後與反射中斷不消耗重試次數。

### modes 反射

並行監聽事件並搶占主任務：受傷／低血／敵對生物接近（戰鬥或逃跑）、溺水（逃出水面）、防繞圈 watchdog（長時間無淨位移就換策略）、死亡（世代計數使進行中任務失效）。中斷靠旗標輪詢加清除 pathfinder 目標實現；主任務被中斷後由 checkpoint 恢復，不遺失進度。

### 記憶

`memory.json` 保存基地／床／箱子位置、里程碑旗標、任務成敗紀錄、熔斷狀態與待恢復承諾；原子寫入（tmp + rename）並保留備份。狀態快照另外輸出供直播畫面與 planner 讀取。記憶檔含世界座標等個人遊玩資料，**不進公開 repo**（見 `.gitignore`）。

## 3. Mineflayer（Mindcraft 之下）

- **技能原語**：`goto`、`digBlock`、`craft`、`placeAt`、`equipBest`、`collectDrops` 等基礎原語，向上組成約數十個技能（採木、挖石、狩獵、烹飪、挖礦、農場、基地建造、探索……）。原語設計參考 Voyager control primitives（MIT）。
- **Modes**：Mindcraft 原生自動反射模式（self-preservation、unstuck、item-collecting 等），自建生存規則也譯入 modes/intent。
- **插件載入順序**：pathfinder 先載入 → pvp / collectblock（collectblock 會自行補載 pathfinder 與 tool）→ tool、armor-manager、hawkeye。版本全部 pin 死（見 `package.json`），舊插件在新版 mineflayer 出問題時能歸因。
- **進食**：自行實作，不使用 `mineflayer-auto-eat`（其傳遞依賴含 GPL-3.0，見 THIRD_PARTY_NOTICES.md）。
- **直播畫面**：prismarine-viewer 提供第一／第三人稱可切換畫面，加上 HUD（血量、飢餓、背包、目前目標與任務佇列）。

## 4. 資料流與邊界

- Muse planner 與 Mindcraft 主體以檔案佇列（JSON）溝通：planner 寫計畫、主體寫狀態快照與事件紀錄；任一邊重啟不影響另一邊。
- 所有外部輸入（觀眾留言、planner 輸出）都視為不可信：任務 id 必須在白名單內、參數做型別與範圍檢查。
- 憑證只經環境變數或本機登入快取進入程序，不寫入 log、狀態快照或直播畫面。

## Mindcraft 為主體

主體為 vendored Mindcraft（MIT，`src/mindcraft/`）；Muse 是唯一模型
（檔案佇列 provider，無外部 API）。自建優點（直播/HUD/副手/彈幕佇列/
食物夜間/任務承諾）整合進 Mindcraft 原生 intent 仲裁、modes 與 commands，
經單一執行槽派發，不另起平行控制迴圈。覆蓋清單：docs/coverage-checklist.md。

## VM 常駐 + Muse 只接 LLM（2026-12-14）

全部常駐流程跑遊戲 VM：`mc-harness`（彈幕 FIFO/注入防護/採納/planner
觸發/回覆發送）、Mindcraft 原生 ActionManager 單一 dispatch 佇列
（承諾/checkpoint/brain log/audit/lag）、surv modes（食物/夜間/副手）、
MemoryBank 生存記憶、agent.update native flows（viewer/HUD/佇列消費）。
Muse 主機只透過 LLM 檔案佇列回答 planner/reviewer/critic/newAction。
詳見 docs/vm-harness.md。

## EXEC_SINGLE_V3 卡死修復（2026-12-14）

三次 Mindcraft 卡死根因：reflex 繞過序列佇列平行執行、mode await
長技能堵住 agent.update、autopilot 與 mode 平行跑技能、同步 publish/
snapshot 阻塞。修復：ActionManager 與 bot runtime 共用單一執行槽
（AsyncLocalStorage 巢狀內聯、reflex 只插隊不平行、dedupe reservation、
佇列上限）、mode fire-and-forget、heartbeat 2 秒 + publish 10 秒、
snapshot 非同步原子寫、scan/look 節流讓步。外部 watchdog
（scripts/mindcraft-watchdog.sh + systemd timer）heartbeat 逾 60 秒
先 SIGUSR2 診斷報告再重啟，30 分鐘內第二次卡死回滾 mc-bot；
mc-mindcraft CPUQuota 150%、MemoryMax 1G。壓力測試
tests/test-exec-single.mjs 驗證 maxConcurrent=1 與 event-loop lag。

## 現況（2026-12-15）

- **線上 executor 是 Mindcraft 整合版**（2026-12-15 切回為主體）：INTENT 單一執行槽下跨夜運行未再凍結，架構故障才回滾自建版；生存推進（食物/基地/鐵裝）仍在持續審計修復。
- **食物危機未解**：熟食儲備曾長期 0（隨身目標 8 + 箱子 16），collectFood 成功率低；
  這是主線推進的瓶頸，修復方向是就近獵食/釣魚/烹煮閉環 + 增量驗證，不要長距離遠征找食物。
- **直播 loading**：誠實 loading（地形 mesh 真就緒才消失、平行 preload、背包圖示名稱 fallback）
  加上 LOADING_CACHE_V1（`blocksStates/<版本>.json` immutable 長快取、worker.js SWR、
  sw.js v2 cache-first 重資產、front.js gzip 預壓 + ETag）。冷載入仍受 worker.js
  （約 63MB、含多版本資料，壓縮後約 1.8MB）與 blocksStates（12MB JSON）解析成本限制；
  若經 Cloudflare，`.json` 預設不進 CDN 快取，需另設 Cache Rule 才會 HIT（需站長授權）。
