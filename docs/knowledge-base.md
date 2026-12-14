# 知識庫與技能庫

- `data/knowledge.json`：完整知識庫（39 類人類技巧、362 條規則，importedAt=2026-12-15-guide0058），含裝備/食物優先序、敵對規則、科技樹、技能映射、策略與來源。
- `data/human-techniques-import.json`：humanTechniques 單獨匯入檔，與 knowledge.json 同步。
- `docs/skill-library/`：技能庫文件（SKILL.md 與 references：playbook、planner-loop、strategy-guide、advancement-route、skill-reference、harness、danmaku-review 等），已去除主機位址、直播網域與連線細節，部署時以 env 填入。
- 實際遊戲記憶（基地/箱子座標、背包、死亡、任務歷史）是 runtime 狀態，不進 repo；格式見 `examples/memory.example.json`。
- 知識庫與記憶分開：知識庫教怎麼做，記憶記經歷過什麼；部署時不可用 repo 版覆蓋線上 memory.json。
