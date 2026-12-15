# Public expert memory and skill libraries

Compiled 2026-12-13. Conclusion: yes, they exist, and the most valuable is Voyager's published learned skill library.

## Voyager (MineDojo)

- MIT-licensed; the repo ships a learned skill library where skills are executable Mineflayer JavaScript programs with descriptions, stored in skills.json — inspectable and loadable into a new world for reuse.
- Skills enter the library only after successful verification and compose: making an iron pickaxe reuses the smelting and stick skills, for example.
- Note: the original targets 1.19 and its control primitives. Before importing into 1.21.4, audit each skill, rewrite the interface, and verify it in our world; never bulk-install blindly.

## Mindcraft

- Open-source Mineflayer agent; skills.js has complete low-level skills: movement, gathering, crafting, smelting, chests, combat, eating. modes are the reflex layer: self-preservation, unstuck, cowardice, self-defense, hunting.
- Worth referencing for reflex priorities and skill-function design, rewritten as our own version.

## minecraft-agent-swarm

- Claims 57 Voyager-style skills plus hand-written ones, with multi-bot division of labor. Reference the skill list and division of labor; do not adopt the multi-bot architecture.

## JARVIS-1, GITM, DEPS, Steve-Eye

- Research agents whose memory and planning methods are worth learning, but mostly papers and model weights, not directly importable Mineflayer skill libraries. JARVIS-1: multimodal memory. GITM: wiki knowledge plus text memory. DEPS: error explanation and plan correction.

## Import principles

- Priority: audit and rewrite Voyager skills one by one, then Mindcraft reflex and skill design, then the agent-swarm skill list.
- Record source, license, what was rewritten, and verification results for every imported skill.
- Only verified skills enter our skill library; failures get a written review.
