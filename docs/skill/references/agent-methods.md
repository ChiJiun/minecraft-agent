# 公開最強 MC Agent 方法套用（2026-12-13）

來源審查：以下只套用公開論文的方法與流程，不複製程式碼、不使用模型權重、
不使用外部 API。KradleBench 第一名 GPT-6.2 Astra 為閉源模型加專有框架，
搬不來；但其 harness 方法可套用（見下）。

### KradleBench harness：事件驅動 + 私人筆記 + 技能參考
- 差異：Kradle 所有模型同一 prompt 同一技能庫，JSON 事件觀察
  （指令完成/聊天/受傷/閒置檢查）觸發組 prompt
  （迴圈規則+技能參考+任務+近期回合+新觀察），模型回 JavaScript+私人筆記，
  沙箱執行；43 skills+27 world 函數是積木非策略。
  我們：規劃子代理非即時待命，無法每事件即時回應；改為事件觸發排程輪
  + 定期輪（30 分鐘）雙軌，bot 反射層處理即時保命。
- 事件驅動觸發：死亡、受傷（hp 大幅下降）、任務鏈完成/全失敗、
  閒置（goal 長時間不變/佇列空）時，規劃輪提前跑，不等定期排程。
  觸發判斷依據 state.json 與 log；cron 定期輪仍保留兜底。
- 私人筆記：遊戲 VM `<MC_HOME>/bot/planner-notes.md`，
  規劃者跨輪保存私人判斷，每輪先讀後更新。
- 技能參考：`references/skill-reference.md` 積木清單
  （白名單任務 requires/provides + world 觀察函數），規劃前必讀。
- 近期回合歷史：遊戲 VM `<MC_HOME>/bot/turn-history.json`，
  保留最近 20 輪 observation/decision/prediction/outcome/lesson，
  組規劃 context 時帶入，避免重複已失敗決策。
- 不套用：模型回任意 JavaScript 沙箱即時執行（安全閘門保留白名單任務）；
  聊天事件（單人世界無其他玩家聊天）。

## 套用的方法

### WALL-E / WALL-EVE：規則學習 + world model 預測
- 每輪規劃先寫預測（任務鏈預期結果），執行後比對 plan-result/state 實際結果。
- 預測與實際衝突時歸納規則，寫入 遊戲 VM `<MC_HOME>/bot/rules.json`
  （id/condition/prediction/actualEvidence/rule/action/hits）。
- 規則精煉與修剪：合併重複、保留 ≤20 條、7 天 0 hits 移除
  （maximum-coverage 精神）。規劃時先查 rules.json，違反規則的任務鏈不排。
- MPC lookahead：候選任務鏈 2-3 條，用規則庫預測結果打分，選最高分執行
  （DEPS goal selector 的啟發式版本，非訓練模型）。

### JARVIS-1：成長記憶
- 情節記憶寫入 `<MC_HOME>/bot/experience.json`：
  what/where/when/outcome/lesson/tags。
- 規劃前依 tags 檢索相似情節，在 plan reason 引用 episode id。

### GITM：子目標分解 + 軌跡範例
- 大目標先分解子目標鏈，每個子目標寫 requires/provides，
  對應白名單任務；成功軌跡存入 experience.json 當範例重用。

### DEPS：Describe-Explain-Plan-Select
- Describe：state.json + log 摘要現況。
- Explain：失敗時先寫解釋（缺哪個前置條件），不直接重試。
- Plan：依解釋重規劃子目標鏈。
- Select：候選子目標依估計步數/距離/前置滿足度/風險打分選一。

### Optimus-1：經驗池摘要
- experience.json 只存文字摘要情節，不存原始多模態資料，
  檢索效率優先（原方法的多模態經驗池簡化版）。

### Plan4MC：階層目標 + 探索新穎度
- 高層選目標區域、低層執行任務；visitedBuckets 記錄去過/失敗區域，
  同區域重複失敗降低優先序，鼓勵換區（count-based exploration 精神）。

## 搬不來的部分與理由
- KradleBench GPT-6.2 Astra：閉源模型與框架，無公開技能/迴圈可套。
- JARVIS-1/Optimus-1/Plan4MC 的訓練控制器（Steve-1/VPT/RL policy）：
  需 GPU 與模型權重，遊戲 VM ARM 無 GPU，且與 mineflayer 架構不合；
  只套記憶與分解方法。
- WALL-EVE 視覺解析與可執行 Python 規則：bot 已有結構化 state.json，
  不需視覺解析；規則以 JSON 條件保存，由規劃子代理判讀，不做任意程式執行。
- DEPS 訓練型 goal selector：改啟發式打分，不訓練神經網路。

## 每輪規劃流程（整合版）
1. Describe：讀 state.json、log、rules.json、experience.json。
2. Explain：對最近失敗寫解釋，對照規則庫（WALL-E 衝突檢查）。
3. Curriculum（Voyager）+ GITM 分解：產 2-3 條候選子目標鏈，
   每鏈寫預測結果（world model）。
4. Select（DEPS/Plan4MC）：依前置滿足、距離、風險、新穎度打分選一。
5. 寫 plan-queue.json，reason 引用 rule/episode id 與預測。
6. Critic（Voyager）：比對實際結果；衝突則新增/精煉規則、
   情節寫入經驗池；成功軌跡存範例。

## 任務流程細節補強（2026-12-14）
- Voyager：curriculum 依狀態與 completed/failed history 選可達任務；每任務以環境回饋、執行錯誤、self-verification critic 迭代，論文上限4輪，失敗後分解或暫跳；成功才入 skill library。我們採最多3次實質嘗試且每次改策略。
- Mindcraft：ActionManager 單一執行槽、timeout/resume、interrupt flag；modes 300ms 反射搶占；self-prompter idle 才注入目標。我們 planner 不覆蓋 active，反射打斷必 checkpoint/resume。
- GITM：goal→sub-goal tree→structured actions→interface feedback；sub-goal 寫 Object/Count/Material/Tool/Info；成功 action list 以 sub-goal 為 key 記憶並摘要。
- DEPS：失敗事件觸發 descriptor→explainer→replan；selector 只在可執行平行子目標中依估計步數/可達性排序。
- JARVIS-1：執行前 self-check 前置與中間狀態，失敗後 self-explain；記憶以任務+情境檢索成功計畫。
- Plan4MC：skill dependency graph 線上搜尋，執行第一技能後依新狀態重新搜尋；失敗換目標/路徑重規劃。
- 統一狀態機與欄位見 planner-loop.md TASK_FLOW_V1 與 <workspace>/minecraft/task-flow-research/report-2026-12-14.md。
