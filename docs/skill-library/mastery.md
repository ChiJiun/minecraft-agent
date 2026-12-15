# Training plan to become an expert

The goal is not to finish reading guides, but to prove improvement with verifiable milestones. The method follows Voyager: plan tasks from state, store successful behaviors in the skill library, self-verify after execution, and write a review plus behavior fix after failure.

## Learned and implemented

- Opening critical path: chop tree, crafting table, wooden pickaxe, mine stone, stone tools — the task chain runs end to end.
- Reflex layer: eating, combat or fleeing, night shelter, self-rescue in water, fall prevention, always flee endermen.
- Single-main-task state machine, goal hysteresis, long-term memory in memory.json.
- Death-review loop: four deaths — drowning, shelter breached, fall damage, mistakenly fighting an enderman — are all fixed into rules.

## Evidence of not being an expert yet

- Died 4 times learning basic survival; health once dropped to 4.9.
- No bed yet, food economy not established, iron gear not reached, base not formed.
- Crafting sometimes produces items that never enter the inventory; exploration paths sometimes fail.

## 2026-12-13 coaching-round progress

- Crash-course import done: Voyager trial3's 55 skills, Mindcraft's 9 reflexes, tech tree/ore heights/mob rules into knowledge.json, loaded at bot startup. Registered in references/imported-skills.md.
- Fixes: crafting-chain gates (stone axe/furnace/bed could not be made), eating to heal at low health, infinite exploration recursion, escaping when trapped in the shelter, failure backoff.
- New skills: mineOre, smeltGeneric, cookFood, getWoolBed, placeBedAndSleep, escapeIfEnclosed, iron-gear crafting.
- Milestone status: 1 in progress (survives the night but health is low), 2 not reached (bed and food), 3 partial (stone sword yes, stone pickaxe crafting timeout to fix), 4 skills ready, not reached.

## Milestone curriculum

1. Survive 3 consecutive nights without dying, health kept at 15+.
2. Make a bed and set the respawn point; keep 10+ food in stock.
3. Full stone tools plus furnace; stable coal and torch supply.
4. Mine iron and make an iron pickaxe, iron sword, and shield.
5. Farm and animal pen established; food self-sufficient.
6. Treehouse base main structure done, with storage, lighting, and fencing.
7. Mine down to diamond level and return safely; diamond tools.
8. Enchanting and villager trading.
9. Explore the Nether and return safely.
10. Ender Dragon and Wither.

## Training rules

- After every death or task failure, write a review into the skill library: cause, new rule, verification method. The same death must never happen twice.
- Every milestone reached needs log evidence plus coordinates and inventory state.
- Verify new behaviors at small scale before deploying; batch deployments to reduce livestream interruptions.
- Review logs regularly for goal thrashing, standing still, and repeated-failure patterns, and fix them.
- When referencing external projects, audit the source and pin versions; never bulk-install blindly.

## All-advancements main line (decided 2026-12-13)

The core goal is now unlocking all advancements (105 non-recipe advancements); curriculum milestones 1–10 are the front section of the story/nether/end trunk of the advancement tree. See projects.md for the full multi-line tree.
Current progress: 6/105 (story 3, adventure 2, husbandry 1; recipe advancements counted separately, 137).
Next batch: smelt_iron, obtain_armor, iron_tools, kill_a_mob, plant_seed, breed_an_animal.
