# Templates for files that never enter the repo

Actual game memory is personal play data: coordinates, inventory, chest contents, deaths, viewer comments. It stays on the game VM and is gitignored. To replicate the project you still need to know the **shape** of those files, so `examples/templates/` contains de-identified templates with fictional values. Copy a template to the real filename on your game VM; never commit the real file.

| Template | Real file (game VM only) | What it holds | Key fields |
|---|---|---|---|
| `info-memory.example.json` | `info-memory.json` | Information memory: what the bot has and where things are, updated event-driven (250ms coalesce) | `self` position/vitals/goal, `inventory`, `equipment` + durability, `progress` advancements/deaths, `world` day/time/weather/biome, `anchors` home/bed/farm/mine/respawn/death, `chests` contents + freshness, `resources` ores/trees, `workstations` crafting table/furnace/enchanting table/anvil/etc., `structures` village/temple/ruin/portal/spawner hints, `crops`, `water`/`lava`, `animals`/`villages` with expiry, `dangers`/`unreachable`, `stock` shortfalls, `food`, `nearby`, `tasks`, `update` trigger stats |
| `memory.example.json` | `memory.json` | Experience memory: what happened and what was learned | `lessons`, `taskExperience` (task, ok, inventory delta), `skillStats`, `knowledgeUse` citation counts, `places`, `starterBase` checklist, `retrievePending` |
| `knowledge.example.json` | `knowledge.json` (shareable, also in `data/`) | Knowledge base: guides and human techniques | `humanTechniques` category → executable technique strings, `oreHeights`, `foodPriority`, `equipmentPriority`, `hostileRules` |
| `awareness.example.json` | `awareness.json` | Spatial awareness runtime state | remembered resources/animals/dangers/death points, `threat`, `goalScores` |
| `state.example.json` | `state.json` | Live snapshot every few seconds for planner/HUD/audit | vitals, goal/queue, `nightTradeoff`, `reserveStock`, `knowledgeRetrieval`, `infoMemory` summary |
| `situation-brief.example.txt` | `situation-brief.txt` | Human/LLM-readable brief the planner reads each round | day/time, vitals, goal/queue, stock shortfalls, known places, night tradeoff, related techniques |
| `queues.example.json` | plan/adopted/danmaku/LLM queues | Messages between harness, planner, reviewer, bot | `planQueue`, `adoptedQueue`, `danmakuItem`, `llmRequest`, `archRequest` |

Rules:

- Coordinates, counts, and comments in templates are fictional placeholders.
- `.gitignore` blocks the real filenames (`memory.json`, `state.json`, queues, world saves, auth cache). If you add a new runtime file, add it to `.gitignore` and add a template here instead.
- Knowledge (`data/knowledge.json`) is the exception: it contains no personal data and is committed in full.
- See `docs/architecture-knowledge.md` for how these files feed the decision layers.
