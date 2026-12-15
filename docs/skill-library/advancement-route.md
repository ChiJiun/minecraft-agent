# Main-line dragon kill → all-advancements route (105, planning curriculum)

**Decided by the user on 2026-12-14: beating the game and killing the dragon is the important main line before all advancements.**
Main-line critical path: survival base → iron shield/armor → diamond/enchanting → Nether fortress blaze rods → Eyes of Ender → stronghold → kill the dragon. Side advancements (farming/villagers/building/redstone/checklists/challenges) are done only in passing or to fill waiting time; never schedule dedicated detours that slow iron, diamond, Nether, or End progress. Villagers only when they speed up enchanting/gear, farms only to food self-sufficiency, building only to a safe base. Switch to all-advancements cleanup mode only after the dragon dies.

Baseline Java 1.21.4; the bot's current count is 105 (story15/nether24/end9/adventure30/husbandry27). Advancements can be done out of order; the tree is only a guide. The optimization target is not following the tree, but **unlocking the most per unit time at the lowest death risk, with each step producing the next batch's prerequisites**.
Scoring formula: score = main-line progress (0-20, higher closer to the dragon kill) + unlocks×3 + prerequisite value (0-5) + parallel benefit (0-3) − risk (0-10) − cost (0-5) − side-quest delay (dedicated side quest −10). Main-line tasks always outrank side quests; side quests are scheduled only when zero-detour in passing, or while the main line waits (smelting/night/growth). Survival hard gates always jump the queue: hp<15, cooked food<8, no bed respawn point, no shield (after iron), no shelter before dark — if any holds, fix it first and schedule no advancement tasks.

## Dependency graph (five layers, arrows = hard prerequisites)

```
L0 Survival base: stone tools + bed + 10 cooked food + 16 torches + shelter
  └→ L1 Iron: raw iron → iron ingots (smelt_iron) → shield/iron pickaxe (iron_tools) → iron armor (obtain_armor)
       ├→ L2a Farming (parallel): seeds (plant_seed) → farm → breeding (breed_an_animal) → taming/fishing/honey
       ├→ L2b Combat (parallel): kill a mob (kill_a_mob) → bow/crossbow → shield deflect (deflect_arrow)
       ├→ L2c Villagers (parallel): trade (trade) → grind Mending → cure (zombie_doctor) → hero
       └→ L3 Diamond/enchanting: diamond pickaxe → obsidian (form_obsidian/lava_bucket)
            → enchanting table (enchant_item) → diamond armor (shiny_gear) → full enchanted set
            ├→ L4 Nether: portal (enter_the_nether) → fortress (find_fortress)
            │    → blaze rods → brewing (brew_potion) → bastion/piglins → netherite (netherite_armor)
            │    → wither skeleton skulls → Wither → beacon (create/full_beacon)
            └→ L5 End: Eyes of Ender → stronghold (follow_ender_eye) → enter the End
                 → kill the dragon (kill_dragon) → dragon egg/breath → End city elytra (elytra)
L6 Cleanup: all biomes/all mobs/all breeding/all foods/all effects (How Did We Get Here),
         trial chambers/mace, Arbalistic, Sniper Duel and other skill challenges
```

Critical path (longest chain): L0→L1→L3→L4 fortress→blaze rods→Eyes of Ender→L5 dragon kill. Farming/villagers/combat/exploration are side lines that only fill waiting time, never occupy the critical path, and never get dedicated trips. Checklist advancements (biomes/mobs/breeding/foods) are recorded from day one and ticked in passing — never re-run across the whole map late-game.

## Batch order (risk/cost low to high)

| Batch | Advancements | Prerequisites | Risk | Parallel |
|---|---|---|---|---|
| B1 | smelt_iron, iron_tools, obtain_armor | Stone pickaxe + iron ore at Y16 | Low (surface/shallow) | Farm seeds |
| B2 side | plant_seed, breed_an_animal, kill_a_mob | In passing / waiting | Low | Only fills smelting waits; stop at food self-sufficiency |
| B3 side | trade, deflect_arrow | Passing a village / shield in hand | Medium | Only to speed the main line via Mending/enchanting |
| B4 | lava_bucket, form_obsidian, mine_diamond, shiny_gear, enchant_item | Iron pickaxe → diamonds at Y-59 | Medium-high (deep caves) | Villager Mending grind |
| B5 | enter_the_nether, find_fortress, obtain_blaze_rod, brew_potion, hot_tourist | Diamond gear + gold armor + fire resistance | High | Piglin pearl trading |
| B6 | follow_ender_eye, enter_the_end, kill_dragon, dragon_egg/breath, elytra | Blaze powder + pearls + bow/arrows/slow falling | Highest | — |
| B7 | netherite_armor, create/full_beacon, hero_of_the_village, zombie_doctor | Bastion/Wither/raid | High | Iron farm |
| B8 | Checklist + skill challenges + How Did We Get Here | Full infrastructure | Dedicated venues | Exploration records |

## Next batch (currently 6/105, low hp, wooden pickaxe only, night of 2026-12-13)

Pass the L0 gate before touching B1. Concrete task chains (allowlist of 43, each chain ≤6):
1. Survival chain: eat (when food exists) → huntFood → cookFood → getWoolBed → sleep. Predicted hp≥15, cooked food≥8, bed respawn point; on failure, do not enter the next chain.
2. Stone-age chain: gatherWood(8) → craftChain → mineStone(20) → craftChain → mineCoal → craftTorches. Predicted stone pickaxe/stone sword/furnace/torches≥16.
3. Iron chain (B1): mineIron or staircaseMine (shallow Y16) → smeltIron → craftIronGear (shield first) → equipArmor → organizeInventory. Unlocks smelt_iron/iron_tools/obtain_armor.
4. Side lines only fill waits: collectSeeds/farmStart only while smelting/at night; stop at food self-sufficiency and return to the main line.
5. Combat chain (B2, daytime, hp≥15, shield in hand): kill_a_mob in passing during huntFood; try deflect_arrow only if a skeleton appears and a shield is equipped — never chase mobs.

## Planning rules

- Each round, check advancements.next first but treat it only as candidates; re-rank with the score above. lava_bucket/form_obsidian/enter_the_nether from next are not scheduled before the iron set is complete.
- Push only the main-line critical chain at a time; side lines only in passing/filling waits, dedicated side trips forbidden; no B7/B8 before the dragon kill. Task chains carry predictions (hp/inventory/advancement changes); the critic judges by actual unlocks and inventory, and failures become rules instead of re-scheduling the same chain.
- Maintain gap records for checklist advancements (biomes/mobs/animals/foods); exploration tasks report new ticks.
- Challenge (fancy-frame) advancements are not scheduled before gear thresholds are met; How Did We Get Here goes last, needing the full venue set of beacon + conduit + dolphin + shulker + warden, etc. (check the 1.21 effect list before executing).
- Develop skill gaps by batch: B4 deep branch mining for diamonds/enchanting-table bookshelves, B5 fortress/brewing/piglins, B6 stronghold location/dragon fight, B7 Wither/beacon/iron farm, B8 trial chambers.

Sources: strategy-guide.md guide compilation; out-of-order advancements and checklist/hardest advancements:
https://gamertagmythras.com/blog/minecraft/minecraft-advancements-list ,
https://gurugamer.com/pc-console/top-12-hardest-to-get-advancements-in-minecraft-1-21-20708
(search snippets; version numbers follow the bot's 1.21.4 count of 105).
