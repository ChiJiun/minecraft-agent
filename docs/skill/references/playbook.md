# Minecraft play learning notes

Compiled 2026-12-13. External skills and memory may contribute methods and knowledge, but third-party code is audited and version-pinned first; never run unknown packages directly.

## The Voyager method

- Automatic curriculum: from current state (inventory, gear, nearby blocks and mobs, biome, time, health/hunger, position) and completed/failed tasks, propose the next feasible task that makes progress.
- Skill library: successful behaviors are stored as reusable JavaScript functions with natural-language descriptions, later retrieved and composed. A skill is the unit of learning, not a single keypress.
- Iterative correction: after execution, use environment feedback, error messages, and self-verification to judge whether it truly completed; on failure, fix and retry up to a cap, then switch tasks or split into smaller ones.
- How it lands here: bot behavior functions declare requires (preconditions) and provides (outputs); after execution, verify inventory/position/block changes, and only record successes into the skill library and long-term memory.

## Survival reflex layer vs planning layer

- The reflex layer handles survival automatically: eat at low hunger, fight or flee approaching hostiles based on weapon and health, dig in at night with low health and no weapon.
- The planning layer owns long-term progression: keep food and weapons in the inventory, upgrade tools, shelter, food economy. The reflex layer must not fight the planning layer for goals; after an emergency, return to the original task.
- Death costs the most: respawn with an empty inventory. Survival outranks any gathering or building; valuables go in chests, and the bed is the key item for respawn point and skipping the night.

## Opening critical path (1.21.x)

- A practiced player has a bed, stone tools, and food in about 10 minutes, an iron pickaxe and shield in 30, and full iron armor in 60. Economy before building; no grand structures in the stone age.
- Opening order: chop 4 logs, make planks, crafting table, sticks, only 1 wooden pickaxe, mine 3 cobblestone for a stone pickaxe, then mine cobblestone for a stone sword, stone axe, and furnace.
- Make only one wooden pickaxe; the rest of the tools go straight to stone. Never mine stone or ores by hand — no drops and wasted time.
- Carry a crafting table, sticks, and cobblestone to remake stone tools anytime. Furnace count and fuel order affect smelting speed; fuel priority is coal, charcoal, planks — never burn logs.
- The bed is the most valuable early item: skip the night, set the respawn point. Night deaths dominate early deaths, so the night policy must be explicit.
- Default movement is walking, not sprinting everywhere; sprinting burns hunger. The food economy relies on planned fishing, farming, and livestock — do not hunt blindly in animal-poor biomes.
- Ore heights follow the post-1.18 rules; diamonds are best around y -59. Do not use old-guide numbers.

## Operational coherence rules

- Only one main task at a time. Switch only when the task is done, clearly failed, or an emergency hits — not every few seconds.
- Goal switches need hysteresis: switch only when the new goal is clearly more important or closer, avoiding oscillation between two goals.
- Fixed action order: look at the target, move into interaction range, equip the right tool, execute, verify the result, pick up drops. Do not spin the head while walking or mine from out of range.
- Finish a whole tree or an ore cluster continuously; do not mine one block and run off. Run crafting chains in one pass: gather materials, place the table, craft, check the inventory.
- Exploration needs a purpose and a range, and records visited places and base coordinates. Exploration completion is judged by actual movement and new information, never declared while standing still.
- Waiting out the night in shelter: stay quiet and alert; do not repeatedly go in and out or switch goals. If hostiles are outside the cover and cannot get in, do not abandon the shelter to flee.
- Long-term memory records base location, bed and chest locations, completed/failed tasks, skill-library functions, and verification conditions. After restart, read memory to restore context instead of guessing from zero.
- Log the reason for every goal switch so incoherence can be inspected and fixed.
