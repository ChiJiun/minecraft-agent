# 自建完整版（self-built branch）

`self-built` 分支保存完整自建版本，作為搬移來源與對照；`main` 是外部專案整合版，以 Mindcraft 為主體、模型呼叫換成 Muse，自建優點整合進其原生架構。不要把 `self-built` 整包覆蓋 `main`，自建模組逐項接成 Mindcraft modes／commands／intent 並驗證後再進 `main`。

## 內容地圖

| 面向 | 位置 |
|---|---|
| 自建 bot 本體、技能、反射、vision | `src/bot/` |
| 知識庫、規則、策略與進度路線資料 | `data/`、`docs/skill/references/strategy-guide.md`、`docs/skill/references/advancement-route.md` |
| 技能清單與匯入技能 | `docs/skill/references/skill-reference.md`、`docs/skill/references/imported-skills.md`、`src/bot/skills-approved/` |
| 記憶與經驗 | `docs/skill/references/public-memory.md`、`docs/skill/references/agent-methods.md`、`data/rules.json` |
| Planner／harness | `docs/skill/references/planner-loop.md`、`docs/skill/references/harness.md`、`docs/muse-adapter.md`、`ARCHITECTURE.md` |
| 主動審計與營運 | `docs/operations.md`、`scripts/health-check.sh`、`scripts/deploy-guard.sh` |
| 彈幕 FIFO／回覆／採納 | `src/danmaku/`、`docs/skill/references/danmaku-review.md` |
| Viewer／HUD／前端 | `src/viewer/`、`src/frontend/`、`docs/skill/references/viewer-projects.md` |
| Cam／回放 | `src/cam/`、`src/replay/` |
| 部署與複製 | `docs/replication.md`、`docs/deployment-ssh.md`、`deploy/systemd/`、`.env.example` |
| 架構比較與覆蓋 | `docs/comparison.md`、`docs/coverage-matrix.md`、`docs/coverage-checklist.md` |
| 參與整合 | `CONTRIBUTING.md`、`ROADMAP.md`、`.github/` |
| 給 Muse 的複製提示 | `docs/muse-replication-prompt.md` |

公開版不含世界存檔、帳號憑證、reply token、真實主機 IP／hostname、SSH key 路徑、家人或其他私人服務資訊；部署值一律用 placeholder 與本機 `.env`。
