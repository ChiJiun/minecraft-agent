# Architecture

minecraft-agent 分三層：非即時的 Muse 規劃層（planner/reviewer/critic 皆 Muse）、即時的 Node.js 執行層、以及 Mineflayer bot 本體。規劃層決定「做什麼」，執行層負責「安全地做完」，反射層保證「活著」。

```mermaid
flowchart LR
    subgraph L1["規劃層 (Muse adapter)"]
        A[目標樹 / 里程碑]
        B[失敗歸因 DEPS-style]
        C[經驗檢索 JARVIS-style]
    end
    subgraph L2["執行層 (Node.js)"]
        D[mainLoop]
        E[任務佇列]
        F[runSkill 承諾+驗證+熔斷]
        G[反射層]
        H[(memory.json)]
    end
    subgraph L3["Bot 層 (Mineflayer)"]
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

## 1. 規劃層（非即時）

- **目標樹**：主線是通關（木 → 石 → 鐵 → 鑽石 → 地獄 → 終界），之後是全部進度。里程碑以「前置條件 → 產出」表達，靈感來自 Plan4MC 的 skill dependency graph：能用圖搜尋解決的依賴就不詢問 Muse，省 token 也更穩定。
- **失敗歸因**：任務失敗時先分類（缺前置、目標不存在、路徑失敗、反射中斷、政策延後、部分進度），再決定重試、換策略或排前置任務——DEPS 的 Describe → Explain → Plan → Select 迴圈的 clean-room 實作。
- **經驗記憶**：成功與失敗的（場景摘要＋計畫＋結果）存成可檢索紀錄，規劃時引用相關經驗——JARVIS-1 memory-augmented planning 的 clean-room 實作；GITM 的三層分解（Decomposer → Planner → Interface）與 text memory 同樣只借鑑概念。
- **觀眾留言**：留言先經審核（回覆與採納分離：回覆不代表採納），採納的建議只對應到白名單任務 id 進入佇列，永遠不直接執行任意指令或程式碼。

## 2. 執行層（即時）

### mainLoop

唯一的主任務派發者，優先序大致為：

1. 反射檢查（水中逃生、戰鬥、進食）——保命優先
2. 中斷任務恢復（pendingResume）
3. 規劃層計畫佇列與觀眾採納佇列
4. 夜間政策（回基地、睡覺、夜間室內工作）
5. 自主里程碑分支（依背包與進度推導下一步）

### 任務佇列

| 佇列 | 性質 |
|---|---|
| 預覽佇列（planQueue） | 依狀態同步推導未來數步，僅供顯示；承諾中的任務釘在首位 |
| 規劃佇列 | 外部規劃層寫入的任務序列，執行前逐項做 preflight 重驗（前置條件、距離、風險） |
| 採納佇列 | 觀眾建議經審核後對應的白名單任務，去重且限量 |
| 延後清單 | 夜間或政策因素延後的任務，條件滿足後恢復 |

### runSkill：任務承諾與驗證

每個任務都經過同一個邊界：

- **承諾（commitment）**：記錄任務 id、開始時間、最小執行時間、嘗試次數與開始時背包快照；一般任務與觀眾建議不得覆蓋承諾中的任務，只能排隊或等中斷後恢復。
- **驗證（verification）**：以背包增量（delta）與遊戲狀態判定成功，不接受「函式回傳 true」就當成功；瞬間完成且無位移／背包變化視為假成功。
- **熔斷（circuit breaker）**：連續失敗進入冷卻並改走備案，避免在同一個失敗點無限重試。
- **Checkpoint**：中斷（反射、死亡、政策延後）時保存位置、血量、背包快照與失敗分類；恢復前做 preflight，情境已失效（如死亡掉裝）就不盲目重跑。
- **失敗分類**：`missing_precondition`、`transient_target_missing`、`transient_path_or_target_moved`、`interrupted_reflex`、`policy_deferred`、`partial_progress`、`unsafe_context`、`failed_retryable`。政策延後與反射中斷不消耗重試次數。

### 反射層

並行監聽事件並搶占主任務：受傷／低血／敵對生物接近（戰鬥或逃跑）、溺水（逃出水面）、防繞圈 watchdog（長時間無淨位移就換策略）、死亡（世代計數使進行中任務失效）。中斷靠旗標輪詢加清除 pathfinder 目標實現；主任務被中斷後由 checkpoint 恢復，不遺失進度。

### 記憶

`memory.json` 保存基地／床／箱子位置、里程碑旗標、任務成敗紀錄、熔斷狀態與待恢復承諾；原子寫入（tmp + rename）並保留備份。狀態快照另外輸出供直播畫面與規劃層讀取。記憶檔含世界座標等個人遊玩資料，**不進公開 repo**（見 `.gitignore`）。

## 3. Bot 層（Mineflayer）

- **技能原語**：`goto`、`digBlock`、`craft`、`placeAt`、`equipBest`、`collectDrops` 等基礎原語，向上組成約數十個技能（採木、挖石、狩獵、烹飪、挖礦、農場、基地建造、探索……）。原語設計參考 Voyager control primitives（MIT）。
- **Modes**：Mindcraft 式的自動反射模式（self-preservation、unstuck、item-collecting 等，MIT 移植／改寫）。
- **插件載入順序**：pathfinder 先載入 → pvp / collectblock（collectblock 會自行補載 pathfinder 與 tool）→ tool、armor-manager、hawkeye。版本全部 pin 死（見 `package.json`），舊插件在新版 mineflayer 出問題時能歸因。
- **進食**：自行實作，不使用 `mineflayer-auto-eat`（其傳遞依賴含 GPL-3.0，見 THIRD_PARTY_NOTICES.md）。
- **直播畫面**：prismarine-viewer 提供第一／第三人稱可切換畫面，疊加 HUD（血量、飢餓、背包、目前目標與任務佇列）。

## 4. 資料流與邊界

- 規劃層與執行層以檔案佇列（JSON）溝通：規劃層寫計畫、執行層寫狀態快照與事件紀錄；任一層重啟不影響另一層。
- 所有外部輸入（觀眾留言、規劃層輸出）都視為不可信：任務 id 必須在白名單內、參數做型別與範圍檢查。
- 憑證只經環境變數或本機登入快取進入程序，不寫入 log、狀態快照或直播畫面。

## Mindcraft 主體 + Muse overlay

主體為 vendored Mindcraft（MIT，`src/mindcraft/`）；Muse 是唯一模型
（檔案佇列 provider，無外部 API）。overlay 只補直播/HUD/副手/彈幕佇列/
食物夜間/任務承諾 state。覆蓋清單：docs/coverage-checklist.md。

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

- **線上 executor 是自建版**（`src/bot/`），不是 Mindcraft。Mindcraft 整合版在 repo `main`
  已含 **ARBITER_V1**（單一執行仲裁）與 ActionManager `resumeAction` 的
  **apply-null** 自激 idle loop 修復及回歸測試，但多次線上切換曾凍結
  （heartbeat stale、watchdog 回滾），**尚未通過跨夜 soak，未切換上線**；
  切換前必須先過壓測 + 連續 3 夜 soak 並保留一鍵回滾，不要未驗證就切。
- **食物危機未解**：熟食儲備曾長期 0（隨身目標 8 + 箱子 16），collectFood 成功率低；
  這是主線推進的瓶頸，修復方向是就近獵食/釣魚/烹煮閉環 + 增量驗證，不要長距離遠征找食物。
- **直播 loading**：誠實 loading（地形 mesh 真就緒才消失、平行 preload、背包圖示名稱 fallback）
  加上 LOADING_CACHE_V1（`blocksStates/<版本>.json` immutable 長快取、worker.js SWR、
  sw.js v2 cache-first 重資產、front.js gzip 預壓 + ETag）。冷載入仍受 worker.js
  （約 63MB、含多版本資料，壓縮後約 1.8MB）與 blocksStates（12MB JSON）解析成本限制；
  若經 Cloudflare，`.json` 預設不進 CDN 快取，需另設 Cache Rule 才會 HIT（需站長授權）。

## SURVIVAL_FSM_V1 生存狀態機（2026-12-15）

自建 runtime（`src/bot/bot.js`）的生存狀態改由 `src/bot/runtime/survival-state.js`
推導：純函式、輸入是幾何與遊戲狀態，不讀旗標。轉移表（`TABLE`）列出每個狀態的
進入/離開條件與不變量：

| 狀態 | 進入 | 離開 | 受保護 |
|---|---|---|---|
| `water_escape` 水中逃生 | 水中且氧氣 ≤16 或眼在水下 | 乾燥（離水、氧氣 20）持續 1.5 秒 | 是，只有死亡可搶占（#59/#60） |
| `night_sealed` 夜間封閉 | 刷怪風險且嚴格封閉 | 風險結束、封閉被破、敵對進格 | 是，格外敵對/低血不拉出（#58） |
| `low_hp_guard` 低血保命 | 血 ≤10、16 格內有敵、未封閉 | 回血或敵離開 | 否 |
| `combat_retreat` 戰鬥撤退 | 12 格內有敵且未封閉，或敵在格內 | 無敵 | 否 |
| `night_exposed` 夜間暴露 | 刷怪風險且未嚴格封閉 | 封閉或風險結束 | 否 |
| `dawn_exit` 天亮脫困 | 封閉且風險結束 | 離開封閉 | 否 |
| `dusk_return` 黃昏返回 | nightRisk level=return | 封閉/上床/風險升級 | 否 |
| `day_surface` 白天地表 | 其餘 | 任何較高狀態 | 否 |

嚴格封閉 = 四面×兩層（腳、眼）實心 + 屋頂實心 + 格內無敵對；舊判定（3 面+屋頂）
保留為 `lenient`，只用於「不要挖出去」。監測每 2 秒比對旗標與幾何：`sheltered`
旗標與幾何不符（持續 4 秒）就清除；夜間有敵或被敵打到而庇護有缺口，只**請求**補封，
由主迴圈在戰鬥反射之後經單一執行槽執行 `sealShelter`，同格連敗 3 次指數退避
（15s→120s）；幽靈 vehicle 由同一判定清除。天亮等待與出口評分沿用線上規則，
改成可單測函式。快照輸出 `survivalState`、`survivalSince`、`survivalViolations`。
測試：`tests/test-survival-fsm.js`（31 項，含死亡 #54–#63 執行層 fixture，假世界，非線上）。
