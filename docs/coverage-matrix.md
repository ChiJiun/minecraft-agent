# Full coverage matrix of mature modules

| Module | Source | Approach | This project's implementation | Status |
|---|---|---|---|---|
| Curriculum | Voyager | Ported pattern | `curriculumState/curriculumNextTask` stage + next task | ✅ |
| Skill library | Voyager | Ported pattern | `recordSkillLibrary/retrieveSkills` success-stats retrieval | ✅ |
| Critic verification | Voyager | Rewritten | Delta + `criticCheck` predicates + false-success interception | ✅ |
| Subgoal tree | GITM (unlicensed) | Clean-room rewrite | `structuredSubgoal/subgoalTree` object/count/tool/requires | ✅ |
| Failure replanning | DEPS (unlicensed) | Clean-room rewrite | Failure classification + nextStrategy + frontier revalidation | ✅ |
| Experience retrieval | JARVIS-1 (unlicensed) | Clean-room rewrite | `retrieveExperience/experienceAdvice` success rates | ✅ |
| Reflex modes | Mindcraft | Ported pattern | MODES registry + combat/water-escape/night/eating reflexes | ✅ |
| Skills library | Mindcraft | Plugins + self-built skills | Mineflayer plugin set + survival skills | ✅ |
| Memory bank | Mindcraft | Rewritten | memory.json + checkpoint + experience memory | ✅ |
| Self-prompter | Mindcraft | Rewritten | Muse planner injects subgoals when idle | ✅ |
| Preflight selector | DEPS/JARVIS | Rewritten | `preflightTask` defers on missing preconditions instead of blindly running | ✅ |
| Dependency graph / skill graph | Plan4MC | Ported algorithm concept | `SKILL_GRAPH/graphPlan/graphFrontier` | ✅ |
| Iterative coding | Voyager/Mindcraft !newAction | Muse provider + self-built sandbox | Muse generates code → controlled subprocess/vm (no fs/network/process, allowlisted api, timeout) → error feedback, max 3 rounds; danmaku cannot trigger it directly | ✅ |
| Danmaku classification routing | Self-built + Mindcraft | Integrated | After FIFO reply, classify: simple → predefined skill directly; complex → Muse !newAction/coder queue, critic delta verification, task-commitment scheduling, result fed back to danmaku and the experience base | ✅ |
| Execution serialization | Mindcraft modes/commands | Self-built fix | ActionManager single queue (commitment/checkpoint/brain/audit/lag); modes/commands/plan/adopted/autopilot all enqueue, no parallel dispatch | ✅ |
| Semantic skill retrieval | Voyager/JARVIS | Local embedding | Muse provider local hashing embedding + success-rate retrieval, no external API | ✅ |
| Model calls | All | **Replaced by Muse** | planner/reviewer/critic all Muse, no external LLM API | ✅ |

## Unique strengths (kept)

| Feature | Description |
|---|---|
| Livestream danmaku FIFO | Comments replied in order (in each comment's language; Chinese comments get Chinese replies), adoption asynchronous, SLA catch-up, quality tiers |
| Offhand use | Shield/torch/food/totem/block context switching, persistent HUD offhand slot |
| Night risk | Judged by mob-spawn light/weather/return reserve, not a dusk cutoff; capability-tiered night travel |
| Food stock info | Carry/chest cooked+raw counts, satiety value, endurance, marginal value; no quota; breeding stock and seeds preserved |
| Task commitment | Subgoal minimum run, checkpoint resume, planner never overwrites |
| Replay saving | Render data recorded for later re-rendering |
| Traffic protection | Viewer cap, per-IP limits, 10TB/month budget |
| Regular completion play | Beginner opening behavior, non-speedrun life-loop rhythm |

| VM-resident harness | Self-built | Integrated | mc-harness danmaku FIFO/planner triggering/LLM queue; the Muse host only serves LLM requests | ✅ |

## Mindcraft native single driver (INTENT_V1, 2026-12-15)

| Item | Implementation | Status |
|---|---|---|
| Intent contract | `src/mindcraft/src/agent/intent.js`: numeric priority, preemptibility, requeue/drop after preemption, timeout, queue TTL, cancel token, delta verify | ✅ repo |
| Single dispatch | ActionManager is the only queue; modes/commands/plan/adopted/coder/autopilot (`__museEnqueue`) only enqueue intents | ✅ repo |
| Survival protection | escapeWater(98)/sealShelter(94)/nightShelter(90)/sleep(88) cannot be preempted by any intent while running (death #59); only !stop/death cancels | ✅ repo |
| Circuit breaker | Per-strategy 3 consecutive failures → exponential backoff (5s→120s) + strategy-rotation hint; survival intents are throttled, not blocked; log throttling, loops must sleep/yield | ✅ repo |
| Hung close-out | Deadline abandon + grace + zombie tracking + non-survival isolation; the slot is released, never fake-dead | ✅ repo |
| Lag localization | Drift sampler (250ms) + lag p50/p95/p99; SIGUSR2 always produces a CPU profile (directory fallback); lag>800ms auto-profiles | ✅ repo |
| Food marginal value | food_reserve mode (acquireScore) → collectFood intent; chest retrieve/deposit by value/slot pressure | ⚠️ awaiting live verification |
| Night risk | nightRiskCalc (spawn time/weather) → night_shelter intent; no dusk cutoff | ✅ repo |
| Offhand | Offhand mode equips through the queue (the old direct bot.equip bypass is fixed) | ✅ repo |
| Task commitment | commitment minMs: intents below shelter tier do not preempt a committed subgoal; requeue and resume after preemption | ✅ repo |
| Planner/danmaku adoption | Mindcraft integration module consumes plan/adopted queues → dispatchSurvivalSkill (preconditions + delta verification); urgent=70 does not preempt survival | ✅ repo |
| Cross-night soak | Compressed fake-world soak passed; **real cross-night soak not done yet, live stays on the self-built executor — no switch until the bar is met** | ❌ unfinished |
