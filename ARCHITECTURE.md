# Architecture

minecraft-agent is built on Mindcraft: Mindcraft's Agent, ActionManager, modes, SelfPrompter, MemoryBank, commands, and skills run the bot in real time (Mineflayer underneath), while Muse answers non-real-time planning requests (planner/reviewer/critic, all Muse) through a provider file queue. The self-built survival strengths (food, night behavior, task commitment, offhand use, danmaku, etc.) are integrated into Mindcraft's native architecture (intent arbitration, modes, commands) rather than bolted on as a parallel control loop.

```mermaid
flowchart LR
    subgraph L1["Muse planner (provider queue)"]
        A[Goal tree / milestones]
        B[Failure attribution, DEPS-style]
        C[Experience retrieval, JARVIS-style]
    end
    subgraph L2["Mindcraft core (Node.js)"]
        D[mainLoop]
        E[Task queues]
        F[runSkill: commitment + verification + circuit breaker]
        G[modes reflexes]
        H[(memory.json)]
    end
    subgraph L3["Mineflayer (under Mindcraft)"]
        I[Skill primitives, Voyager-style]
        J[modes, Mindcraft-style]
        K[Plugins: pathfinder/collectblock/pvp/...]
    end
    A --> E
    B --> E
    H --> C --> A
    D --> E --> F --> I --> K
    G -.preempts.-> F
    J -.auto-reflex.-> K
    F --> H
```

## 1. Muse planner (non-real-time)

- **Goal tree**: the main line is beating the game (wood → stone → iron → diamond → Nether → End), then all advancements. Milestones are expressed as "preconditions → outputs", inspired by Plan4MC's skill dependency graph: dependencies that graph search can resolve are never asked of Muse, saving tokens and improving stability.
- **Failure attribution**: a failed task is classified first (missing precondition, target absent, path failure, reflex interruption, policy deferral, partial progress), then retried, re-strategized, or given prerequisite tasks — a clean-room implementation of the DEPS Describe → Explain → Plan → Select loop.
- **Experience memory**: successes and failures (scene summary + plan + outcome) are stored as retrievable records and cited during planning — a clean-room implementation of JARVIS-1 memory-augmented planning. GITM's three-layer decomposition (Decomposer → Planner → Interface) and text memory are likewise borrowed as concepts only.
- **Viewer comments**: comments are reviewed first (replying and adopting are separate: a reply does not mean adoption). Adopted suggestions map only to allowlisted task ids entering the queue; arbitrary commands or code are never executed directly. Replies to viewer comments follow the comment's language — Chinese comments get Chinese replies (see the danmaku docs, DANMAKU_LANG_V1).

## 2. Mindcraft core (real time)

### mainLoop

The single dispatcher of main tasks, roughly in this priority order:

1. Reflex checks (escape water, combat, eating) — survival first
2. Resuming interrupted tasks (pendingResume)
3. Muse planner queue and adopted viewer-suggestion queue
4. Night policy (return to base, sleep, indoor night work)
5. Autonomous milestone branches (next step derived from inventory and progress)

### Task queues

| Queue | Nature |
|---|---|
| Preview queue (planQueue) | Next few steps derived synchronously from state, display only; the committed task is pinned first |
| Planner queue | Task sequence written by the Muse planner; each item is re-validated with preflight (preconditions, distance, risk) before running |
| Adopted queue | Allowlisted tasks mapped from reviewed viewer suggestions, deduplicated and capped |
| Deferred list | Tasks deferred by night or policy, resumed once conditions are met |

### runSkill: task commitment and verification

Every task passes through the same boundary:

- **Commitment**: records task id, start time, minimum run time, attempt count, and an inventory snapshot at start. Ordinary tasks and viewer suggestions may not overwrite a committed task; they queue or wait for an interruption and resume.
- **Verification**: success is judged by inventory delta and game state, never by "the function returned true". Instant completion with no movement or inventory change counts as a false success.
- **Circuit breaker**: repeated failures enter cooldown and switch to a fallback, avoiding infinite retries at the same failure point.
- **Checkpoint**: on interruption (reflex, death, policy deferral), save position, health, inventory snapshot, and failure class. Preflight before resuming; if the situation is no longer valid (e.g. gear lost on death), do not blindly rerun.
- **Failure classes**: `missing_precondition`, `transient_target_missing`, `transient_path_or_target_moved`, `interrupted_reflex`, `policy_deferred`, `partial_progress`, `unsafe_context`, `failed_retryable`. Policy deferrals and reflex interruptions do not consume retry attempts.

### modes reflexes

Listen to events in parallel and preempt the main task: damage / low health / nearby hostiles (fight or flee), drowning (escape to the surface), an anti-loop watchdog (no net displacement for a long time means switch strategy), and death (a generation counter invalidates in-flight tasks). Interruption works via flag polling plus clearing the pathfinder goal; the main task then resumes from its checkpoint without losing progress.

### Memory

`memory.json` stores base/bed/chest locations, milestone flags, task success/failure records, circuit-breaker state, and pending commitments; writes are atomic (tmp + rename) with a backup kept. A state snapshot is exported separately for the livestream view and the planner. The memory file contains personal play data such as world coordinates and **does not go into the public repo** (see `.gitignore`).

## 3. Mineflayer (under Mindcraft)

- **Skill primitives**: `goto`, `digBlock`, `craft`, `placeAt`, `equipBest`, `collectDrops`, and similar basics compose into a few dozen skills (chop wood, mine stone, hunt, cook, mine ores, farm, build a base, explore, ...). Primitive design follows Voyager control primitives (MIT).
- **Modes**: Mindcraft's native auto-reflex modes (self-preservation, unstuck, item-collecting, etc.); self-built survival rules are also translated into modes/intent.
- **Plugin load order**: pathfinder first → pvp / collectblock (collectblock loads pathfinder and tool itself) → tool, armor-manager, hawkeye. All versions are pinned (see `package.json`) so problems with old plugins on newer mineflayer can be attributed.
- **Eating**: implemented in-house; `mineflayer-auto-eat` is not used (its transitive dependencies include GPL-3.0; see THIRD_PARTY_NOTICES.md).
- **Livestream view**: prismarine-viewer provides a switchable first-/third-person view plus a HUD (health, hunger, inventory, current goal, and task queue).

## 4. Data flow and boundaries

- The Muse planner and the Mindcraft core communicate through a file queue (JSON): the planner writes plans; the core writes state snapshots and event records. Either side can restart without affecting the other.
- All external input (viewer comments, planner output) is untrusted: task ids must be allowlisted, and parameters are type- and range-checked.
- Credentials enter the process only via environment variables or a local login cache, and are never written to logs, state snapshots, or the livestream view.

## Mindcraft as the core

The core is vendored Mindcraft (MIT, `src/mindcraft/`); Muse is the only model (file-queue provider, no external API). Self-built strengths (livestream/HUD/offhand/danmaku queue/food and night behavior/task commitment) are integrated into Mindcraft's native intent arbitration, modes, and commands, dispatched through a single execution slot, with no parallel control loop. Coverage list: docs/coverage-checklist.md.

## Resident on the VM + Muse only serves the LLM (2026-12-14)

All resident processes run on the game VM: `mc-harness` (danmaku FIFO / prompt-injection defense / adoption / planner triggering / reply sending), Mindcraft's native ActionManager single dispatch queue (commitment/checkpoint/brain log/audit/lag), surv modes (food/night/offhand), MemoryBank survival memory, and agent.update native flows (viewer/HUD/queue consumption). The Muse host only answers planner/reviewer/critic/newAction through the LLM file queue. See docs/vm-harness.md.

## EXEC_SINGLE_V3 freeze fix (2026-12-14)

Root causes of three Mindcraft freezes: reflexes bypassing the serial queue and running in parallel, modes awaiting long skills and blocking agent.update, autopilot and modes running skills in parallel, and synchronous publish/snapshot blocking. Fixes: ActionManager and the bot runtime share a single execution slot (AsyncLocalStorage nested inlining, reflexes jump the queue but never run in parallel, dedupe reservation, queue cap), fire-and-forget modes, 2-second heartbeat + 10-second publish, asynchronous atomic snapshot writes, and throttled scan/look with yielding. An external watchdog (scripts/mindcraft-watchdog.sh + systemd timer) sends SIGUSR2 for a diagnostic report then restarts if the heartbeat is stale over 60 seconds, and rolls back to mc-bot on a second freeze within 30 minutes; mc-mindcraft has CPUQuota 150% and MemoryMax 1G. Stress test tests/test-exec-single.mjs verifies maxConcurrent=1 and event-loop lag.

## Current state (2026-12-15)

- **The live executor is the Mindcraft-integrated build** (switched back as the core on 2026-12-15): it ran across the night under the INTENT single execution slot without freezing again; rollback to the self-built build happens only for architecture faults. Survival progress (food/base/iron gear) is still under continuous audit and repair.
- **The food crisis is unresolved**: cooked-food reserves sat at 0 for a long time (target 8 carried + 16 in chest) and collectFood has a low success rate. This is the bottleneck for main-line progress; the fix direction is a nearby hunt/fish/cook loop with delta verification, not long expeditions for food.
- **Livestream loading**: honest loading (the indicator disappears only when terrain meshes are truly ready, parallel preload, inventory icon name fallback) plus LOADING_CACHE_V1 (`blocksStates/<version>.json` immutable long cache, worker.js SWR, sw.js v2 cache-first for heavy assets, front.js gzip pre-compression + ETag). Cold load is still bound by parsing worker.js (about 63MB including multi-version data, about 1.8MB compressed) and blocksStates (12MB JSON); behind Cloudflare, `.json` does not enter the CDN cache by default and needs a Cache Rule to HIT (requires site-owner authorization).
