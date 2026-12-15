# Flagship harness comparison (KradleBench benchmark, 2026-12-13)

The model stays the Muse subagent; it is not replaced. The KradleBench framework and GPT-6.2 Astra are closed, but the method is public: JSON event observations → one prompt (loop rules + skill reference + task + recent turns + observation) → the model returns JS + private notes → sandbox execution; 43 skills + 27 world functions are the building blocks. YC Labs minecraft-agent-harness (MIT, open source): a Pi core loop + Mineflayer tools; the agent observes/reasons/remembers/acts/writes scripts, inspired by Mindcraft. It needs a model API key; here the Muse subagent replaces the API (shim prototype verified), and only its tool/script/note design is borrowed.

| Dimension | Flagship (Kradle/YC) | Ours (after upgrade) | Gap |
|---|---|---|---|
| Observation | JSON event observations | state.json v2: 46 slots/gear/threats/weather/biome/events/metrics, 10-second snapshots | No visual observation (structured is enough) |
| Triggering | Prompt assembled instantly per event | Events write planner-trigger.json + 15-minute schedule check + 30-minute backup round; reflex layer for real-time survival | Minute-scale planning latency (subagent not on real-time standby); combat relies on reflexes |
| Prompt | Loop rules + skill reference + task + recent turns | planner-loop.md + skill-reference.md + turn-history.json + planner-notes.md | Aligned |
| Skill blocks | 43 skills + 27 world | 20 allowlisted tasks + approved-skill extension; world observation field groups | Fewer than 43; filled gradually via approved skills |
| Writing code | Model returns JS, executed instantly in a sandbox | Planner writes JS → skill-review.js static review (no require/process/eval/fs/network/chat/timers) → skills-approved/ loaded on restart, 120-second timeout | Not instant; restart to load (safety over speed) |
| Private notes | Persisted across turns | planner-notes.md read/written across rounds | Aligned |
| Memory/learning | Notes + script accumulation | rules.json rule learning (WALL-E), experience.json episodes (JARVIS-1), skills into the library (Voyager) | Methods aligned |
| Self-evaluation | Leaderboard score | metrics.json: deaths/success rate/stalls/per-task stats/milestones, reported regularly by planning rounds | No multi-agent match evaluation (single-player world) |
| Multi-agent | Cooperation/conflict/economy | Single bot | Not applicable (single-player livestream survival) |
| Model | GPT-6.2 Astra real-time API | Muse subagent batch planning | Thinking quality/speed gap cannot be eliminated; compensated by rule-base and skill-library accumulation |

## Upgrade items (this round, 2026-12-13)
1. Observation v2, event queue, trigger file, and metrics written into next/bot.js (awaiting batch-deployment verification).
2. Approved-skill pipeline: <workspace>/minecraft/harness/skill-review.js + skills-staging template; at startup the bot loads <MC_HOME>/bot/skills-approved/*.js and auto-adds them to the allowlist.
3. Planning schedule becomes a 15-minute event check: with no trigger and <30 minutes since the last planning round, finish fast (cost control); with a trigger or at 30 minutes, run the full Voyager/WALL-E/DEPS flow and ack the trigger.
4. skill-reference.md completed with the 20 tasks + world fields + interface file list.

## Public-source optimization (deployed and verified 2026-12-13 20:55 Taipei)
Source review: YC Labs minecraft-agent-harness (MIT, Pi loop + Mineflayer tools + script writing; needs a model API, design only), Mindcraft (MIT, skills.js 38 blocks / world 21 sensors / modes 300ms reflexes / coder sandbox), Voyager (MIT skill library), mineflayer-statemachine (MIT, behavior trees; not adopted, to avoid conflicting with the existing loop), Baritone (segmented paths/incremental fallback; Java, not adopted), WALL-E/JARVIS-1/GITM/DEPS/Plan4MC (methods in agent-methods.md), KradleBench (closed; methodology aligned).
Applied and deployed (1 restart, live 200):
- Approved-skill hot loading: skills-approved/ changes load and join the allowlist within 5 seconds, no restart (measured: harnessProbe reviewed APPROVED then hot-loaded successfully; probe removed).
- Skill breadth 20→27 allowlisted tasks: mineCoal/placeTorch/collectSeeds/buildNetherPortal/unstuck/returnBase/pillarUp (Mindcraft blocks mapped to existing functions).
- Observation freshness: state.json 10s→3s, instant snapshot on event triggers (measured mtime updating every 3 seconds).
- Composite evaluation score metrics.score (advancements*2 + success rate*30 − deaths*5 + calm nights*3; 10.1 points at deployment: 6 advancements / success rate 0.337 / 3 deaths); metrics persist and never reset to zero.
Remaining gaps: minute-scale planning (subagent not real-time), 27 skills vs the flagship 43+27, no visual observation.

## TASK_FLOW_V1 (2026-12-14)
Task commitment uses a single active slot + provisional queue; completion is verified by baseline/delta predicates; reflex interruptions save a checkpoint and resume; failures are classified, then finitely retried / given prerequisites / decomposed / deferred; replanning changes only the unfinished frontier. Details and sources: planner-loop.md TASK_FLOW_V1, agent-methods.md task-flow detail reinforcements, <workspace>/minecraft/task-flow-research/report-2026-12-14.md. Acceptance metric: unfinishedSwitches=0.
