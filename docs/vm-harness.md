# VM-resident harness + Muse only serves LLM requests

Architecture (2026-12-14): **the game VM runs all resident processes; the Muse host only answers LLM requests** (planner / reviewer / critic / newAction). No external LLM API.

## Division of labor

| Flow | Runs on | Implementation |
|---|---|---|
| Paper server, Mindcraft bot, survival skills | Game VM | `mc-server` / `mc-mindcraft` |
| Livestream viewer/HUD/offhand/danmaku server/traffic protection/replay | Game VM | `mc-viewer` / `mc-cam` / `mc-replay` |
| Danmaku tail, FIFO, dedupe, prompt-injection defense, official reply sending (replies follow each comment's language; Chinese comments get Chinese replies), adoption routing | Game VM | `mc-harness` (`src/harness/harness.js`) |
| Planner trigger watching, plan-queue writing, critic triggering, lessons | Game VM | `mc-harness` |
| Task commitment/queues/checkpoint, modes reflexes, food/night/offhand | Game VM | Mindcraft native ActionManager / modes / MemoryBank |
| planner / reviewer / critic / newAction inference | Muse host | LLM file-queue worker (hook + backup cron) |
| Audit / guides / task space | Muse host | Periodic LLM work (not real-time resident) |

## LLM file-queue provider

- VM: `/srv/minecraft/harness/llm-queue/request-<id>.json` `{id, role, at, system, turns, meta}`, role ∈ planner/reviewer/critic/newaction. The Mindcraft provider (`src/models/muse.js`) points `MUSE_MODEL_DIR` at the same directory.
- Muse host: `scripts/llm-sync.py pull` syncs requests to the inbox; after Muse answers, it writes outbox `response-<id>.json {id,text}` and `llm-sync.py push` sends it back to the VM. The sync script is transport only, with no harness logic.
- Timeouts: after 240s the VM advances the FIFO with a fallback reply for the reviewer; after 600s the planner round is abandoned and the bot's autonomous autopilot continues — nothing deadlocks.

## Mindcraft-native (no parallel loops fighting over dispatch)

- **ActionManager** is the sole dispatch authority: modes / commands / plan / adopted / coder / autopilot skills all `enqueue` into the single queue; commitment (subgoal, minimum run, checkpoint/pendingResume), brain log, audit, and event-loop lag stats all live in ActionManager.
- **modes**: `surv_*` reflexes (combat/water escape/night/eating/anti-loop/food reserve/pickup/offhand native equip); overlapping stock modes are off by default to avoid double reflexes.
- **commands**: 46 survival skills + native queries `!foodReserve !nightRisk !offhand !commitment !brainLog !curriculum !skillGraph !experience`.
- **MemoryBank**: places + survival memory (base/bed/chest, food, night, offhand, commitment, lessons, brain log, audit), persisted to `memory-bank.json` and synced with the bot `memory.json` anchors.
- **agent.update** (300ms) drives native flows: viewer/HUD state publishing, plan/adopted/coder queue consumption, brain-audit log; the integration module has no setInterval.
- Other project modules: Voyager curriculum/skill library/critic, GITM subgoal tree, DEPS failure replanning, JARVIS experience retrieval, Plan4MC dependency graph — all clean-room/ported-pattern integrations exposed as native queries (see coverage-matrix.md).

## Replication

1. Game VM: Paper + this repo's `src/mindcraft` + `src/bot` + `src/viewer` + `src/harness`; systemd units in `deploy/systemd/` (including `mc-harness`).
2. Muse host: set `GAME_VM_HOST` / `SSH_KEY_PATH` / `CONNECT_PROXY`, run `llm-sync.py pull` from a hook every 5 seconds, and wake Muse to answer only when requests exist.
3. You provide: the game VM, a legitimate Minecraft account (an offline bot does not comply with Mojang guidelines; see replication.md), the public URL, and the authorization boundary.

## INTENT_V1 single driver (2026-12-15)

All producers only submit intents to ActionManager; none drives the bot directly:

| Producer | Intent priority | After preemption |
|---|---|---|
| surv_water_escape / escapeWater | 98 (protected) | drop (mode re-triggers) |
| surv_self_preservation / fleeOrFight | 96 | drop |
| sealShelter | 94 (protected) | drop |
| surv_night_shelter / nightShelter | 90 (protected) | drop |
| sleep | 88 (protected) | drop |
| surv_cowardice / hunger(eat) / anti_circle | 85 / 80 / 70 | drop |
| planner urgent | 70 | requeue |
| food_reserve / collectFood | 60 | requeue (circuit-breaker rotation hunt/cook/farm) |
| commands | 50 | requeue |
| offhand / adopted / plan / coder / autopilot | 40 / 35 / 30 / 25 / 20 | requeue or drop (coder) |

Rules: a protected intent is never preempted while running (death #59: a low-health reflex interrupted escapeWater and the bot drowned); combat/hunger/night triggers are suppressed while in water; the same skill is deduplicated across producers; the queue is bounded (soft 12 / hard 32); stale intents expire by TTL and never run; repeated failures circuit-break with exponential backoff; a hung intent is deadline-abandoned and its zombie isolated from non-survival dispatch; completion is judged by delta verify (dispatchSurvivalSkill delta), never by the function's return value.

Bypasses fixed (Mindcraft layer): offhand calling `bot.equip` directly, stock self_preservation calling `setControlState/clearControlStates` directly, the idle handler calling `pathfinder.stop` directly, idle_staring stealing the view, `_executeResume` calling `_executeAction` directly, the integration module's plan calling the executor directly (bypassing preconditions/delta verification), every mode recomputing a snapshot every tick (now a single shared snapshot + one entity scan), agent update loop overrun with no sleep, requestInterrupt throwing when a plugin is missing, and the SIGUSR2 profile being swallowed by cooldown. The embedded runtime side (src/bot/bot.js) must honor the `__museSingleDriver` contract: autopilot/reflexes go only through `__museEnqueue`.

### Soak bar (all required before switching the executor)

1. `node tests/soak-mindcraft.mjs` (compressed fake-world) passes: single execution, lag p99 < 200ms, bounded queue, no hung/zombie.
2. Real cross-night soak: ≥3 consecutive nights with no freeze and no watchdog restart; heartbeat (`mindcraft-heartbeat.json`) lag p99 < 200ms, bounded queue, zombies=0.
3. Keep one-click rollback to the self-built build; until the bar is met, live stays on the self-built mc-bot.

Current status: (1) passed (see test output); (2) **not run yet** — do not claim live success.
