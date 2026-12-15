# Applying public top MC agent methods (2026-12-13)

Source review: only the methods and processes from public papers are applied below — no copied code, no model weights, no external APIs. KradleBench's #1, GPT-6.2 Astra, is a closed model with a proprietary framework and cannot be ported, but its harness method can be applied (see below).

### KradleBench harness: event-driven + private notes + skill reference
- Difference: in Kradle, every model gets the same prompt and skill library; JSON event observations (command finished/chat/damage/idle check) trigger prompt assembly (loop rules + skill reference + task + recent turns + new observation), the model returns JavaScript + private notes, executed in a sandbox; 43 skills + 27 world functions are building blocks, not strategy. Here: the planner subagent is not on real-time standby and cannot respond to every event instantly, so this becomes a dual track of event-triggered scheduled rounds + periodic rounds (30 minutes), with the bot reflex layer handling real-time survival.
- Event-driven triggers: on death, damage (large hp drop), task chain completion/total failure, or idleness (goal unchanged for a long time / empty queue), run the planner round early instead of waiting for the periodic schedule. Trigger judgment uses state.json and logs; the periodic cron round remains as backup.
- Private notes: `<MC_HOME>/bot/planner-notes.md` on the game VM; the planner keeps private judgments across rounds, reading then updating each round.
- Skill reference: the building-block list in `references/skill-reference.md` (allowlisted task requires/provides + world observation functions); must read before planning.
- Recent-turn history: `<MC_HOME>/bot/turn-history.json` on the game VM keeps the last 20 rounds of observation/decision/prediction/outcome/lesson, included when assembling planning context to avoid repeating failed decisions.
- Not applied: model-returned arbitrary JavaScript executed instantly in a sandbox (the safety gate keeps allowlisted tasks); chat events (single-player world, no other players chatting).

## Methods applied

### WALL-E / WALL-EVE: rule learning + world-model prediction
- Each planning round writes a prediction first (expected task-chain outcome), then compares it with the actual plan-result/state after execution.
- When prediction and reality conflict, induce a rule into `<MC_HOME>/bot/rules.json` on the game VM (id/condition/prediction/actualEvidence/rule/action/hits).
- Rule refinement and pruning: merge duplicates, keep ≤20 rules, remove rules with 0 hits in 7 days (maximum-coverage spirit). Check rules.json before planning; task chains that violate a rule are not scheduled.
- MPC lookahead: generate 2–3 candidate task chains, predict outcomes with the rule base, score them, and execute the highest (a heuristic version of the DEPS goal selector, not a trained model).

### JARVIS-1: growing memory
- Episodic memory goes to `<MC_HOME>/bot/experience.json`: what/where/when/outcome/lesson/tags.
- Before planning, retrieve similar episodes by tags and cite episode ids in the plan reason.

### GITM: subgoal decomposition + trajectory examples
- Decompose big goals into subgoal chains first, each subgoal with requires/provides mapped to allowlisted tasks; successful trajectories are stored in experience.json as reusable examples.

### DEPS: Describe-Explain-Plan-Select
- Describe: summarize the situation from state.json + logs.
- Explain: on failure, write the explanation first (which precondition is missing); do not retry directly.
- Plan: replan the subgoal chain from the explanation.
- Select: score candidate subgoals by estimated steps/distance/precondition satisfaction/risk and pick one.

### Optimus-1: experience-pool summaries
- experience.json stores only text-summary episodes, no raw multimodal data; retrieval efficiency first (a simplified version of the original multimodal experience pool).

### Plan4MC: hierarchical goals + exploration novelty
- High level picks goal regions, low level executes tasks; visitedBuckets records visited/failed regions, repeated failure in one region lowers its priority and encourages switching regions (count-based exploration spirit).

## What cannot be ported, and why
- KradleBench GPT-6.2 Astra: closed model and framework, no public skills/loop to apply.
- JARVIS-1/Optimus-1/Plan4MC trained controllers (Steve-1/VPT/RL policy): need GPUs and model weights; the game VM is ARM with no GPU, and they do not fit the Mineflayer architecture. Only the memory and decomposition methods are applied.
- WALL-EVE visual parsing and executable Python rules: the bot already has structured state.json, so no visual parsing is needed; rules are stored as JSON conditions interpreted by the planner subagent, with no arbitrary code execution.
- DEPS trained goal selector: replaced by heuristic scoring, no neural network training.

## Per-round planning flow (integrated)
1. Describe: read state.json, logs, rules.json, experience.json.
2. Explain: explain recent failures against the rule base (WALL-E conflict check).
3. Curriculum (Voyager) + GITM decomposition: produce 2–3 candidate subgoal chains, each with a predicted outcome (world model).
4. Select (DEPS/Plan4MC): score by precondition satisfaction, distance, risk, and novelty; pick one.
5. Write plan-queue.json; the reason cites rule/episode ids and the prediction.
6. Critic (Voyager): compare with the actual outcome; on conflict, add/refine rules and write the episode to the experience pool; store successful trajectories as examples.

## Task-flow detail reinforcements (2026-12-14)
- Voyager: the curriculum picks reachable tasks from state and completed/failed history; each task iterates with environment feedback, execution errors, and a self-verification critic — the paper caps this at 4 rounds, then decomposes or temporarily skips; only successes enter the skill library. Here: at most 3 substantive attempts, changing strategy each time.
- Mindcraft: ActionManager single execution slot, timeout/resume, interrupt flag; modes reflex preemption at 300ms; the self-prompter injects goals only when idle. Here: the planner never overwrites the active task, and reflex interruptions always checkpoint/resume.
- GITM: goal→sub-goal tree→structured actions→interface feedback; sub-goals carry Object/Count/Material/Tool/Info; successful action lists are memorized and summarized keyed by sub-goal.
- DEPS: failure events trigger descriptor→explainer→replan; the selector ranks only executable parallel sub-goals by estimated steps/reachability.
- JARVIS-1: self-check preconditions and intermediate state before execution, self-explain after failure; memory retrieves successful plans by task + situation.
- Plan4MC: online search over the skill dependency graph; after executing the first skill, re-search from the new state; on failure, switch goals/paths and replan.
- Unified state machine and fields: planner-loop.md TASK_FLOW_V1 and <workspace>/minecraft/task-flow-research/report-2026-12-14.md.
