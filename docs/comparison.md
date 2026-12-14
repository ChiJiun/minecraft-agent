# 與成熟 Minecraft Agent 架構比較

| 面向 | Voyager | Mindcraft | GITM | DEPS | JARVIS-1 | Plan4MC | 本專案 minecraft-agent |
|---|---|---|---|---|---|---|---|
| 模型呼叫 | OpenAI GPT-4/3.5 API | 多家 API 或本地 Ollama | GPT-3.5 API | OpenAI API | OpenAI API | 離線預生成圖，線上不需 | **Muse 自己**（planner/reviewer/critic），不接外部 LLM API |
| 任務 | 自動課程逐任務 | 對話/self-prompter 目標 | 目標分解 sub-goal tree | 失敗後重規劃 frontier | 記憶輔助規劃 | skill graph 搜尋 | 主線課程 + 結構化子目標 + 小目標承諾（最小執行/3 次上限/checkpoint 恢復） |
| 技能 | LLM 寫 JS 入技能庫，embedding 檢索 | 內建 skills library | structured actions | RL controller | VPT 控制器 | RL skill policy | Mineflayer 插件 + 自建生存技能 + 技能庫成功統計檢索 + coder sandbox |
| 記憶 | 向量技能庫 | memory bank | text memory | 狀態文字描述 | 經驗記憶（未完整釋出） | 技能圖 | memory.json（基地/床/箱）+ 經驗記憶 100 筆 + 技能庫 + checkpoint |
| 反射 | 無（靠任務迴圈） | modes（自保/脫困等） | 無 | 無 | 無 | 無 | modes 註冊表 + 戰鬥/逃水/夜間/進食反射，毫秒級搶占 |
| 驗證 | LLM critic + 環境回饋 | 任務 timeout | 子目標完成判定 | selector 預估步數 | self-check/explain | 圖前置條件 | delta 增量驗證 + critic 謂詞 + preflight + 失敗分類換策略 |
| 直播彈幕 | 無 | 無 | 無 | 無 | 無 | 無 | 第一/三人稱直播、HUD/背包/副手、彈幕 FIFO 回覆與採納 |
| 成本 | API 費用高 | API 或本地 GPU | API 費用 | API+GPU | API+GPU | 離線訓練成本 | Muse 免費額度；bot 反射零模型成本 |
| 環境 | MC 1.19 Fabric | Java 至 1.21.11 | 鍵鼠操作 | MineDojo 模擬器 | MineDojo/MCP | 改版 MineDojo | Paper 1.21.4 + Mineflayer |

## 取捨結論

- 能直接採用的開源模組就用：Mineflayer 插件群（pathfinder/collectblock/tool/
  armor-manager/pvp/hawkeye，MIT/ISC，pin 版本）。
- MIT 專案（Voyager/Mindcraft/Plan4MC）移植模式：modes、技能庫、課程、
  skill graph、checkpoint。
- 無授權專案（GITM/DEPS/JARVIS-1）只 clean-room 重寫概念：結構化子目標、
  失敗歸因重規劃、經驗檢索，不抄碼。
- 自建只保留：直播前端、彈幕系統、安全邊界、Muse adapter。
- 模型呼叫全部換成 Muse：planner 規劃、reviewer 回覆留言、critic 歸因，
  本地 delta 謂詞做第一道驗證，不燒外部 API。
