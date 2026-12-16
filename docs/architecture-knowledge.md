# Muse Minecraft architecture: files and decisions (2026-12-15)

## In one line

The knowledge base was useless before not because its content was wrong, but because it was **not wired into decisions**: 616 guide entries were only read as a summary by the planner, and the bot itself never consulted them (`techniqueFor()` was defined but never called). KB_RETRIEVAL_V1 wires it in: at the start of each skill it retrieves the roughly 8 most relevant entries for the current situation, writes them to the log, state, and planner brief, and counts usage so effectiveness is measurable.

## File architecture (who stores what)

| File | Location | Stores | Written by | Read by |
|---|---|---|---|---|
| `knowledge.json` knowledge base | Game VM bot directory (repo `data/`) | 63 categories / 616 human techniques, tech tree, mob rules, food/gear priorities, strategy stages | Guide search adds hourly (should switch to adding only for new situations) | Bot loads at startup; KB retrieval; planner summary |
| Skill library (code) | About 46 skills in `bot.js` + Mindcraft modes/commands | The "hands": executable functions to chop wood, mine, hunt, cook, build a home, escape water, fight, store in chests, etc. | Muse development/deployment | Decision layer dispatch |
| Skill library (docs) | skill references: playbook / strategy-guide / planner-loop / advancement-route | Human opening, main-line route, planning rules | Maintained by Muse | Planner LLM each round |
| `memory.json` experience memory | Game VM (not in repo) | Task success/failure, lessons, taskExperience, skill stats, deaths, base/chest anchors, knowledgeUse citation counts | Bot settles after execution | Planning and failure attribution |
| `info-memory.json` information memory | Game VM (not in repo) | What you have and where things are: inventory, gear durability, progress, home/bed/chest coordinates and contents, resource/animal/danger points, stock gaps | Event-driven: updates on every change (250ms coalescing) | Agent decisions, planner brief, retrieving gear after respawn |
| `awareness.json` spatial awareness | Game VM runtime | Spatial memory of resources/animals/dangers/death points, threat model, goal scores | Perception every tick | Goal selection, rule warnings |
| `state.json` + `situation-brief.txt` | Game VM | Live state snapshot + situation brief for the planner (night tradeoff, stockpiling, information memory, relevant guides) | Bot every ~3 seconds | Planner, audit, livestream HUD |
| Danmaku queue / LLM queue | Game VM harness ↔ Muse host | Comment FIFO replies, adopted tasks, architecture repair requests | harness | reviewer / planner |

Division of labor: **the knowledge base teaches how, the skill library is the hands, experience memory records what happened, information memory records the current situation, and the decision brain decides what to do.** Actual game memory (coordinates/inventory/deaths) never goes to GitHub, only format examples.

## Decision architecture (who decides, how often)

```
Viewer comments ──review (FIFO reply first)──► adopted queue (allowlisted tasks) ──┐
                                                                                  ▼
Muse planner (minute-scale, reads brief) ──task queue──► intent arbitration INTENT (single execution slot)
                                                                                  ▲
Bot local situation judgment (second-scale)                                       │
  envTaskScores environment scoring / goalScorer goal scoring                     │
  nightTradeoff / deathCost ──────────────────────────────────────────────────────┤
                                                                                  ▼
Mindcraft modes reflexes (ms~s, survival first) ──preempt──► runSkill (commitment + delta verification + settlement)
  escape water 98 > combat 96 > seal in 94 > night 90 > sleep 88                  │
  > hunger 80 > food 60 > commands 50 > offhand 40 > adopted 35                   ▼
  > planner 30 > auto 20                                                    Mineflayer skill primitives
                                                                                  │
        Settlement writes back memory.json (experience) + info-memory.json (information, event-driven)
```

- **Decision split**: Mindcraft modes reflexes (real-time survival, never waiting on the LLM), bot local scoring (second-scale, continuous scoring by environment/stock/distance/day-night, no hard thresholds — the agent weighs it), Muse planner (minute-scale, reads the situation-brief and queues tasks). Comments can only become allowlisted tasks through review; they cannot control the bot directly.
- **Single execution slot**: all intents queue through INTENT arbitration; survival intents are not preempted, avoiding multiple loops fighting over the bot (the main cause of early freezes).
- **Skill settlement**: runSkill records the commitment and an inventory snapshot at start, verifies success/failure by actual delta at the end, and writes experience memory; failures are recorded for learning only and never circuit-break execution (NO_THRESHOLD).

## How the knowledge base becomes useful (KB_RETRIEVAL_V1)

1. **Situation tags**: skill name + live state (in water / low oxygen / low health / no cooked food / night / underground / raining / no pickaxe / no bed / nearby mob types) → tag set.
2. **Retrieval**: tags map through reflexIndex to categories (+10 points), then keyword scoring over the 616 rules (hit +2). Threshold-style old rules (e.g. "don't fight below hp<12") and snapshot-type info (tod=/coordinates) are down-weighted because they conflict with the "no thresholds, agent judgment" direction.
3. **Only about 8 entries**: at most 2 per category, deduplicated, so the brief is not flooded with guides.
4. **Three outlets**: the `[knowledge retrieval]` log (citation evidence), `state.knowledgeRetrieval` (auditable), and the "relevant guides" line in the situation-brief (the planner actually reads it every round).
5. **Effectiveness measurement**: `memory.knowledgeUse` counts total citations and category distribution; the audit compares skill outcomes after citation, so "are the guides helping?" can be answered with data instead of gut feeling.

Measured (unit test, repo snapshot of 51 categories): for escapeWater + low health/low oxygen/night/zombie, it cited the drowning time limit, near-death foraging order, healing cost, and getting ashore first at low health in water — exactly what the moment needed, not random guides.

## Not done yet (suggested order)

1. Stop the fixed hourly +11-entry quota; add entries only for new situations/new deaths, and merge overlapping categories (food has at least 8, night/hostiles at least 8).
2. Turn the ~30 most useful entries into executable checks (written directly into skills, like AIM_CLEAR's 4.5-block mining reach); guide text stays as backup.
3. Clean out threshold-style old rules (~148 entries) and snapshot-type entries, or mark them down-weighted (down-weighted already, not deleted).
4. The repo knowledge base lags the live one by 12 categories (51 vs 63); when syncing, push knowledge only, never game memory.
5. Citation-effectiveness loop: at skill settlement, record "which guides were cited this time and how it turned out", then auto-down-weight useless entries as data accumulates.

## Honest limits

- Retrieval is keyword scoring, not semantic understanding; situations the tags do not cover may not cite the right entries.
- Citation ≠ execution: guides entering the brief and log does not mean the planner/agent follows them; convergence relies on effectiveness measurement and making entries executable.
- Deployment and natural-log verification status are in the reports; do not claim real-combat effectiveness before a natural `[knowledge retrieval]` log appears.

## Information-first decisions (INFO_FIRST_DECISION_V1, 2026-12-16)

Strategies anyone mentions (store supplies and reset, craft a tool first, return to a known chest, …) are reference examples/knowledge only — they must not be encoded as the agent's fixed option menu or a dedicated branch. The architecture center is the information layer: game rules/mechanics, tool uses, state effects, costs/risks/opportunities, and principles (stay alive, preserve supplies, advance the main line) presented as values in the situation-brief (`decisionInfoLine`), knowledge retrieval, and the information cache. The planner/agent judges and composes its own action sequence from that information, including combinations nobody suggested. Local code provides primitives, continuous cost/risk scores, and time-critical safety reflexes (drowning, sealing, fleeing); named local outcomes are information, not orders. Audit of the 2026-12-16 decision functions: TOOL_ACTION/TOOL_CRAFT (generic cost scoring over craft/retrieve/gather/defer), MINE_RESTOCK and HOME_FOOD_RETURN (generic opportunity-cost / known-supply retrieval pricing) are information scoring and stay; WATER_STARVE_RESET's `store_reset` outcome remains as a local reflex composition (pillar + store + reset primitives) because a drowning/starving bot cannot wait for the planner — it is triggered by scored mechanics (swim ETA, starvation damage, progress, supply value, retrieval cost), and its KB advice now states facts/costs rather than a prescribed option. Honest limit: named local outcomes and task-level skills still exist, so this is information-first, not yet a fully free-form planner.
