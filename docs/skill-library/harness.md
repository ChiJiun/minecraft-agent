# 旗艦 Harness 對照（KradleBench 標竿，2026-12-13）

模型維持 Muse 子代理，不替換。KradleBench 框架閉源、GPT-6.2 Astra 閉源，
方法公開：JSON 事件觀察 → 同一 prompt（迴圈規則+技能參考+任務+近期回合+觀察）
→ 模型回 JS+私人筆記 → 沙箱執行；43 skills+27 world 函數是積木。
YC Labs minecraft-agent-harness（MIT 開源）：Pi 核心迴圈 + Mineflayer 工具，
agent 觀察/推理/記憶/行動/寫腳本，靈感來自 Mindcraft；需模型 API key，
我們以 Muse 子代理取代 API（shim 原型已驗證），只學其工具/腳本/筆記設計。

| 維度 | 旗艦（Kradle/YC） | 我們（升級後） | 差距 |
|---|---|---|---|
| 觀察 | JSON 事件觀察 | state.json v2：46槽/裝備/威脅/天氣/生物群系/事件/metrics，10秒快照 | 無視覺觀察（結構化足夠） |
| 觸發 | 每事件即時組 prompt | 事件寫 planner-trigger.json + 15分鐘排程檢查 + 30分鐘兜底輪；反射層即時保命 | 規劃延遲分鐘級（子代理非即時待命），戰鬥靠反射 |
| Prompt | 迴圈規則+技能參考+任務+近期回合 | planner-loop.md + skill-reference.md + turn-history.json + planner-notes.md | 已對齊 |
| 技能積木 | 43 skills + 27 world | 20 白名單任務 + 核准技能擴充；world 觀察欄位群 | 數量少於 43，靠核准技能逐步補 |
| 寫程式 | 模型回 JS 沙箱即時執行 | 規劃者寫 JS → skill-review.js 靜態審查（禁 require/process/eval/fs/網路/chat/定時器）→ skills-approved/ 重啟載入，120秒逾時 | 非即時、需重啟載入（安全換速度） |
| 私人筆記 | 跨回合保存 | planner-notes.md 跨輪讀寫 | 已對齊 |
| 記憶/學習 | 筆記+腳本累積 | rules.json 規則學習（WALL-E）、experience.json 情節（JARVIS-1）、技能入庫（Voyager） | 已對齊方法 |
| 自我評測 | leaderboard 分數 | metrics.json：死亡/成功率/停頓/每任務統計/里程碑，規劃輪定期報告 | 無多 agent 對戰評測（單人世界） |
| 多 agent | 協作/衝突/經濟 | 單 bot | 不適用（直播單人生存） |
| 模型 | GPT-6.2 Astra 即時 API | Muse 子代理批次規劃 | 思考品質/速度差距不可消除，靠規則庫與技能庫累積補 |

## 升級項目（2026-12-13 本輪）
1. 觀察 v2、事件佇列、觸發檔、metrics 寫入 next/bot.js（待批次部署驗證）。
2. 核准技能管線：<workspace>/minecraft/harness/skill-review.js + skills-staging 範本；
   bot 啟動載入 <MC_HOME>/bot/skills-approved/*.js 並自動加入白名單。
3. 規劃排程改 15 分鐘事件檢查：無觸發且距上次規劃 <30 分鐘快速結束（控成本）；
   有觸發或滿 30 分鐘跑完整 Voyager/WALL-E/DEPS 流程並 ack 觸發。
4. skill-reference.md 補齊 20 任務 + world 欄位 + 介面檔案清單。

## 公開來源最佳化（2026-12-13 20:55 台北部署驗證）
來源審查：YC Labs minecraft-agent-harness（MIT，Pi 迴圈+Mineflayer 工具+寫腳本，
需模型 API 只學設計）、Mindcraft（MIT，skills.js 38 積木/world 21 感測/modes
300ms 反射/coder 沙箱）、Voyager（MIT 技能庫）、mineflayer-statemachine（MIT，
行為樹，未導入避免與現有迴圈衝突）、Baritone（分段路徑/增量回退，未導入 Java）、
WALL-E/JARVIS-1/GITM/DEPS/Plan4MC（方法已在 agent-methods.md）、KradleBench
（閉源，方法論對齊）。
已套用部署（重啟1次，live 200）：
- 核准技能熱載入：skills-approved/ 變更 5 秒內載入加白名單，免重啟
  （實測 harnessProbe 審查 APPROVED 後熱載入成功，探針已移除）。
- 技能廣度 20→27 白名單任務：mineCoal/placeTorch/collectSeeds/
  buildNetherPortal/unstuck/returnBase/pillarUp（Mindcraft 積木對應既有函式）。
- 觀察新鮮度 state.json 10s→3s，事件觸發即時快照（實測 mtime 3 秒更新）。
- 複合評測分數 metrics.score（成就*2+成功率*30-死亡*5+安穩夜*3，
  部署時 10.1 分：成就6/成功率0.337/死亡3），metrics 持久化不歸零。
仍差距：規劃分鐘級（子代理非即時）、技能 27 對旗艦 43+27、無視覺觀察。

## TASK_FLOW_V1（2026-12-14）
任務承諾採單一 active slot + provisional queue；完成以 baseline/delta predicate 驗證；反射打斷保存 checkpoint 並恢復；失敗分類後有限重試/補前置/分解/延後；重規劃只改未完成 frontier。細節與來源見 planner-loop.md TASK_FLOW_V1、agent-methods.md 任務流程細節補強、<workspace>/minecraft/task-flow-research/report-2026-12-14.md。驗收指標 unfinishedSwitches=0。
