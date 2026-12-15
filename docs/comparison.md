# Comparison with mature Minecraft agent architectures

| Aspect | Voyager | Mindcraft | GITM | DEPS | JARVIS-1 | Plan4MC | This project: minecraft-agent |
|---|---|---|---|---|---|---|---|
| Model calls | OpenAI GPT-4/3.5 API | Several APIs or local Ollama | GPT-3.5 API | OpenAI API | OpenAI API | Offline pre-generated graph, none online | **Muse itself** (planner/reviewer/critic), no external LLM API |
| Tasks | Automatic curriculum, task by task | Conversation / self-prompter goals | Goal decomposition, sub-goal tree | Replanning frontier after failure | Memory-augmented planning | Skill graph search | Main-line curriculum + structured subgoals + subgoal commitment (minimum run / cap of 3 / checkpoint resume) |
| Skills | LLM writes JS into a skill library, embedding retrieval | Built-in skills library | Structured actions | RL controller | VPT controller | RL skill policy | Mineflayer plugins + self-built survival skills + skill-library success-stats retrieval + coder sandbox |
| Memory | Vector skill library | Memory bank | Text memory | Text state description | Experience memory (not fully released) | Skill graph | memory.json (base/bed/chest) + 100 experience records + skill library + checkpoint |
| Reflexes | None (task loop) | modes (self-preservation/unstuck, etc.) | None | None | None | None | modes registry + combat/water-escape/night/eating reflexes, millisecond preemption |
| Verification | LLM critic + environment feedback | Task timeout | Subgoal completion check | Selector-estimated step count | Self-check/explain | Graph preconditions | Delta verification + critic predicates + preflight + failure classification with strategy switching |
| Livestream danmaku | None | None | None | None | None | None | First/third-person livestream, HUD/inventory/offhand, danmaku FIFO replies (in each comment's language; Chinese comments get Chinese replies) and adoption |
| Cost | High API fees | API or local GPU | API fees | API + GPU | API + GPU | Offline training cost | Muse free quota; bot reflexes cost zero model calls |
| Environment | MC 1.19 Fabric | Java up to 1.21.11 | Keyboard/mouse | MineDojo simulator | MineDojo/MCP | Modified MineDojo | Paper 1.21.4 + Mineflayer |

## Tradeoff conclusions

- Use open-source modules directly where possible: the Mineflayer plugin set (pathfinder/collectblock/tool/armor-manager/pvp/hawkeye, MIT/ISC, pinned versions).
- Port patterns from MIT projects (Voyager/Mindcraft/Plan4MC): modes, skill library, curriculum, skill graph, checkpoint.
- Unlicensed projects (GITM/DEPS/JARVIS-1) are clean-room concept rewrites only: structured subgoals, failure-attribution replanning, experience retrieval — no copied code.
- Self-built code is kept only for: livestream frontend, danmaku system, safety boundary, Muse adapter.
- All model calls are replaced by Muse: planner plans, reviewer replies to comments, critic attributes failures, and local delta predicates are the first verification pass — no external API spend.
