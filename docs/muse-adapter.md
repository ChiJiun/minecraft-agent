# Muse Adapter (the only entry point for model calls)

Mature Minecraft agents (Voyager / Mindcraft / GITM / DEPS / JARVIS-1) originally called external LLM APIs such as OpenAI. This project replaces every model call with **Muse itself**: planner, reviewer, and critic are all Muse, with **no external LLM API** — the repo has no LLM API key and needs none.

## Role mapping

| Model role in mature projects | This project |
|---|---|
| Voyager curriculum / action / critic (GPT-4) | Muse planner (curriculum and task selection) + local delta critic predicates + Muse failure attribution |
| Mindcraft chat / self-prompter (several APIs) | Muse planner (injects the next subgoal when idle) |
| GITM decomposer / planner | Muse decomposes the main line into structured subgoals (object/count/tool) |
| DEPS describe→explain→replan | Local failure classification → Muse reads the class and experience, then replans the frontier |
| JARVIS-1 memory-augmented planning | Local experience-memory retrieval → Muse cites success rates while planning |
| Viewer comment review | Muse reviewer (FIFO in-order replies in each comment's language (Chinese comments get Chinese replies); adoption judgment goes to the planner asynchronously) |

## File interface (adapter contract)

Muse and the bot exchange files only — no network ports, no credentials:

- `state.json` (bot → Muse): coordinates, hp/food, inventory, queues, subgoal commitment, `taskFlow` (failure classification/checkpoint), `integration` (modes/skillGraph/curriculum/skill library).
- `plan-queue.json` (Muse planner → bot): `{id, priority, tasks:[{id,label}]}`; the bot re-validates each item with preflight at task boundaries and skips missing preconditions instead of blindly running.
- `adopted-queue.json` (Muse reviewer → bot): allowlisted tasks from adopted viewer suggestions; they do not jump the queue inside the minimum execution window.
- `memory.json` (bot-local): base/bed/chest, skill-library stats, experience memory, checkpoint. Runtime state, not in the repo.
- Danmaku FIFO (`src/danmaku/`): comments are claimed in order → Muse replies → done; adoption judgment is asynchronous and never blocks replies.

## Boundaries

- Mindcraft modes reflexes (combat, water escape, night shelter, eating) run locally in the bot in real time, never waiting for Muse.
- Viewer comments are untrusted input: they can only become suggestions, executed only after Muse review and allowlist matching.
- The rest of the harness uses open-source modules where possible (Mineflayer plugins; MIT-pattern ports of modes/skill library/skill graph); self-built code is kept only for the livestream frontend, danmaku, safety boundary, and this adapter.
