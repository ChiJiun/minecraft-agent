# 成熟模組完整覆蓋矩陣

| 模組 | 來源 | 方式 | 本專案實作 | 狀態 |
|---|---|---|---|---|
| 課程 curriculum | Voyager | 移植模式 | `curriculumState/curriculumNextTask` 階段+下一任務 | ✅ |
| 技能庫 skill library | Voyager | 移植模式 | `recordSkillLibrary/retrieveSkills` 成功統計檢索 | ✅ |
| Critic 驗證 | Voyager | 重寫 | delta 增量 + `criticCheck` 謂詞 + 假成功攔截 | ✅ |
| 子目標樹 | GITM（無授權） | clean-room 重寫 | `structuredSubgoal/subgoalTree` object/count/tool/requires | ✅ |
| 失敗重規劃 | DEPS（無授權） | clean-room 重寫 | 失敗分類 + nextStrategy + frontier 重驗 | ✅ |
| 經驗檢索 | JARVIS-1（無授權） | clean-room 重寫 | `retrieveExperience/experienceAdvice` 成功率 | ✅ |
| 反射 modes | Mindcraft | 移植模式 | MODES 註冊表 + 戰鬥/逃水/夜間/進食反射 | ✅ |
| 技能 library | Mindcraft | 採用插件+自建技能 | Mineflayer 插件群 + 生存技能 | ✅ |
| Memory bank | Mindcraft | 重寫 | memory.json + checkpoint + 經驗記憶 | ✅ |
| Self-prompter | Mindcraft | 重寫 | Muse planner idle 注入小目標 | ✅ |
| Preflight selector | DEPS/JARVIS | 重寫 | `preflightTask` 缺前置延後不盲跑 | ✅ |
| 依賴圖 skill graph | Plan4MC | 移植演算法概念 | `SKILL_GRAPH/graphPlan/graphFrontier` | ✅ |
| 迭代寫碼 iterative coding | Voyager/Mindcraft !newAction | Muse provider + 自建 sandbox | Muse 產生程式→受控子程序/vm（無 fs/network/process、白名單 api、timeout）→錯誤回饋最多 3 次；彈幕不能直接觸發 | ✅ |
| 彈幕分類路由 | 自建 + Mindcraft | 整合 | FIFO 回覆後分類：簡單→預定義技能直達；複雜→Muse !newAction/coder queue，critic delta 驗證、任務承諾排程、結果回饋彈幕與經驗庫 | ✅ |
| 執行序列化 | Mindcraft modes/commands | 自建修復 | ActionManager 單一佇列（承諾/checkpoint/brain/audit/lag），modes/commands/plan/adopted/autopilot 全 enqueue，無平行 dispatch | ✅ |
| 語意技能檢索 | Voyager/JARVIS | 本地 embedding | Muse provider 本地 hashing embedding + 成功率檢索，無外部 API | ✅ |
| 模型呼叫 | 全部 | **換 Muse** | planner/reviewer/critic 皆 Muse，無外部 LLM API | ✅ |

## 獨有優點（保留）

| 功能 | 說明 |
|---|---|
| 直播彈幕 FIFO | 留言依序回覆、採納非同步、SLA 補回、品質分級 |
| 副手善用 | 盾/火把/食物/圖騰/方塊情境切換，HUD 常駐副手格 |
| 夜間風險 | 以刷怪光照/天氣/回程預留判斷，非黃昏一刀切；能力分級夜行 |
| 食物核心 | 熟食身上 8 + 箱子 16 常駐，留種畜種子 |
| 任務承諾 | 小目標最小執行、checkpoint 恢復、planner 不覆蓋 |
| 回放保存 | 渲染資料錄製，之後可重新渲染 |
| 流量保護 | 觀眾上限、per-IP 限制、10TB/月預算 |
| 常規通關 | 初學者開局行為、非 speedrun 生活圈節奏 |

| VM 常駐 harness | 自建 | 整合 | mc-harness 彈幕 FIFO/planner 觸發/LLM 佇列，Muse 主機只接 LLM 請求 | ✅ |

## Mindcraft 原生單一駕駛（INTENT_V1，2026-12-15）

| 項目 | 實作 | 狀態 |
|---|---|---|
| Intent 契約 | `src/mindcraft/src/agent/intent.js`：數值優先序、可搶占性、搶占後 requeue/drop、timeout、佇列 TTL、cancel token、增量 verify | ✅ repo |
| 單一派工 | ActionManager 唯一佇列；modes/commands/plan/adopted/coder/autopilot（`__museEnqueue`）只 enqueue intent | ✅ repo |
| 保命保護 | escapeWater(98)/sealShelter(94)/nightShelter(90)/sleep(88) 執行中不可被任何 intent 搶占（死亡 #59）；只有 !stop/死亡 cancel | ✅ repo |
| 熔斷 | per-strategy 連敗 3 次指數退避（5s→120s）+ 策略輪替提示；保命 intent 節流不封鎖；log 節流、迴圈必 sleep/yield | ✅ repo |
| Hung 結案 | deadline abandon + grace + zombie 追蹤 + 非保命隔離，槽位釋放不假死 | ✅ repo |
| Lag 定位 | drift sampler（250ms）+ lag p50/p95/p99；SIGUSR2 必產 CPU profile（目錄 fallback）；lag>800ms 自動 profile | ✅ repo |
| 食物 8+16 | food_reserve mode（carry deficit）→ collectFood intent（requeue、熔斷輪替 hunt/cook/farm）；箱子 16 由 runtime chestStore 執行 | ⚠️ 待線上驗證 |
| 夜間風險 | nightRiskCalc（刷怪時刻/天氣）→ night_shelter intent；黃昏不一刀切 | ✅ repo |
| 副手 | offhand mode 經佇列 equip（原直呼 bot.equip 繞過已修） | ✅ repo |
| 任務承諾 | commitment minMs：低於庇護級的 intent 不搶占承諾中小目標；搶占後 requeue 恢復 | ✅ repo |
| planner/彈幕採納 | Mindcraft 整合模組消費 plan/adopted queue → dispatchSurvivalSkill（前置+delta 驗證）；urgent=70 不搶保命 | ✅ repo |
| 跨夜 soak | compressed fake-world soak 通過；**真實跨夜 soak 未做，線上維持自建 executor，未過門檻不切換** | ❌ 未完成 |
