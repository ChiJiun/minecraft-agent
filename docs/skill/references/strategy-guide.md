# Minecraft strategy guide (all-advancements route, for the planner)

Compiled from searches on 2026-12-13; version baseline Java 1.21.4 (the bot's pinned version).
Principle: guides give the optimal order for "human speedrun/survival" play; the planner must translate it into allowlisted task chains the bot can execute. Human techniques the bot cannot do or that are too risky (MLG water bucket, bed-bomb dragon one-cycle, lava casting) are listed as not adopted, replaced with robust alternatives.
Core goal: all advancements (projects.md, bot count 105). Advancements are independent and the tree is only a guide, unlockable out of order, so ordering follows prerequisite cost and risk, not tree order.

## Overall route (stage thresholds; pass the gate before the next stage)

### Stage 0: Opening (Day 1)
Order: 5-10 logs → crafting table → **wooden pickaxe only** (other wooden tools are waste) → 20+ cobblestone → stone pickaxe/stone axe/stone sword/furnace → coal or charcoal → torches → food → bed (3 wool + 3 planks) → shelter before dark. A village is an opening shortcut: bed, hay bales (wheat), crops, iron golem iron, and workstations are all takeable; record coordinates on finding one.
- Tasks: gatherWood → craftChain → mineStone → huntFood/getWoolBed → sleep
- Gate: full stone tools, bed respawn set, cooked food ≥10, torches ≥16.

### Stage 1: Iron age (Day 2-3)
Iron ore is best at Y≈16 (underground) or exposed in high mountains; coal at Y≈96/cliff faces.
**Allocation order for the first iron (guide consensus)**: shield (1 iron + 6 planks, the biggest survival upgrade) → iron pickaxe (3) → bucket (3) → full iron armor (24) → iron sword/shears/anvil.
In parallel: chest storage, wheat/potato fields, animal pen (keep 2 each of cows/sheep/chickens for breeding, never kill them all), sugarcane field (paper → books → enchanting/villagers).
- Tasks: staircaseMine → smeltIron → craftIronGear, farmStart, animalPen
- Gate: full iron armor + shield + bucket, food self-sufficient, base with bed/chest/furnace/crafting table.
- Advancements: smelt_iron, obtain_armor, iron_tools, plant_seed, breed_an_animal, kill_a_mob.

### Stage 2: Diamond and enchanting
Diamonds at Y=-59 branch mining (spacing 2-3 blocks), redstone on the same layer; gold Y≈-16, lapis Y≈0.
Diamond priority: diamond pickaxe (obsidian/enchanting-table prerequisite) → enchanting table (2 diamonds + 1 book + 4 obsidian) → diamond armor. The enchanting table needs 15 bookshelves (45 leather + 135 paper) to open level 30; experience sources: villager trading, Nether quartz, furnaces.
Enchanting targets: pickaxe Efficiency IV + Unbreaking III + Fortune III (a second with Silk Touch), armor Protection IV + Unbreaking III, boots Feather Falling IV, bow Power V + Infinity or Mending.
**Mending cannot be rolled at the enchanting table — only villager librarian trades** — which is why the villager line is irreplaceable.
- Tasks: staircaseMine (deep), enchantGear; missing: branchMineDiamond, craftEnchantTable, bookshelfFarm (skills to add).
- Advancements: mine_diamond, shiny_gear, enchant_item, form_obsidian, lava_bucket.

### Stage 3: Villager economy (parallel with stage 2, earlier is better)
- Profession workstations: librarian = lectern, fletcher = fletching table (sticks for emeralds, early money printer), farmer = composter (crops for emeralds), armorer = blast furnace, weaponsmith = grindstone (diamond gear trades).
- **Trade rerolling**: before trading with a villager, break and replace the workstation to reroll the trade table; reroll the librarian until Mending/Protection IV/Fortune III, then lock it in (one trade locks it).
- **Curing zombie villagers** (weakness potion + golden apple): since 1.20.2 a single cure reaches the discount cap; repeat curing gives no extra discount (the old "cure 5 times" guide advice is outdated, do not use it). After the discount, enchanted books can drop to 1 emerald. Curing also unlocks the Zombie Doctor advancement.
- Hero of the Village (winning a raid) discount stacks with the cure discount for 40 minutes.
- Safety: villagers in single trading-hall rooms (workstation + bed), protected from zombies/lightning turning them into witches; villager breeding needs beds + food (bread/carrots/potatoes).
- Tasks: tradeVillager (current safe policy allows only emeralds-for-food / crops-for-emeralds; **needs expansion**: buying enchanted books, lectern rerolling, curing flow — skills to add).
- Advancements: trade, zombie_doctor, hero_of_the_village, summon_iron_golem.

### Stage 4: Nether
Entry gate: iron armor or better + shield + bow + food + 2 stacks of blocks; **wear one gold armor piece** (piglins won't attack unprovoked).
Priority: fortress (blaze rods = Eyes of Ender + brewing, wither skeleton skulls 2.5% drop, nether wart) → bastion (gold, ancient debris, netherite upgrade template in the treasure room) → piglin bartering (gold ingots for ender pearls, about 4.7% for 2-4; speedruns rely on this, the bot can use it with gold reserves).
Ancient debris at Y=15-16 branch mining (never exposed, not found in caves); bed/TNT blast mining is efficient but high-risk for the bot — **pickaxe first, re-evaluate once fire-resistance potions are ready**.
Fire-resistance potions (brewed from magma cream) are Nether insurance; buckets are useless in the Nether (water evaporates).
Nether movement 1 block = 8 Overworld blocks; the Subspace Bubble advancement uses long portal travel.
- Tasks: buildNetherPortal (already allowlisted); missing: netherFortress, blazeHunt, piglinBarter, ancientDebrisMine, brewPotion (to add).
- Advancements: enter_the_nether, find_fortress, obtain_blaze_rod, brew_potion, return_to_sender, uneasy_alliance, netherite_armor, hot_tourist.

### Stage 5: Ender Dragon
Gate: enchanted diamond gear, Power bow + 2-3 stacks of arrows (or Infinity), 2-3 slow-falling potions (guide consensus: more life-saving than netherite armor), bucket, golden apples, ender pearls, blocks. Before entering the End, sleep in a bed by the stronghold to set respawn; bring no valuables (void loss is total).
Two-phase fight: shoot out the 10 crystals first (8 exposed shot from the ground, 2 caged need pillar climbing and cage removal; crystal explosions hurt — never point-blank) → when the dragon perches on the fountain, slash its head from the side; while it flies, bow its head.
**Bed-bomb one-cycle is a speedrun technique; the bot does not adopt it** (extreme timing precision, explosion self-damage).
Endermen: don't look directly, or wear a carved pumpkin; a water bucket drives them back.
- Missing: strongholdLocate (Eye of Ender triangulation), dragonFight, endCityLoot.
- Advancements: follow_ender_eye, enter_the_end, kill_dragon, dragon_egg, dragon_breath, elytra, levitate, respawn_dragon.

### Stage 6: Late-game all-advancements cleanup
- Wither → beacon (create_beacon/full_beacon): fight the Wither in a long underground tunnel or under bedrock; a full beacon needs 164 mineral blocks, so iron/gold farms come first.
- Automation: iron farm (villagers + zombie), experience farm, mob tower, villager breeder — serving beacons, enchanting, and the trade economy; small first, then big, always verifiable.
- Challenge advancements last, needing dedicated venues:
  - How Did We Get Here (all effects at once, widely considered the hardest): needs the full setup of beacon array + conduit + dolphin + shulker + warden + elder guardian + raid + trial, etc.; long-duration potions first, short ones last. About 27 effects in 1.21; check the current version's list before executing.
  - Adventuring Time (all biomes), Two by Two (breed all animals), A Balanced Diet (all foods), Monsters Hunted (all hostile mobs): all checklist-type, ticked gradually from exploration records and breeding farms; the planner maintains gap lists.
  - Arbalistic, Sniper Duel and other skill-type: schedule dedicated sessions after full gear.
- Trial chambers (1.21): mace, wind charges, ominous trials — enter only with full enchanted gear.

## Ore height quick reference (1.21.4)
| Ore | Best Y | Notes |
|---|---|---|
| Coal | 96 (visible on cliff faces) | Wooden pickaxe can mine it |
| Iron | 16 (mountains 232) | Stone pickaxe or better |
| Copper | 48 | Large veins in dripstone caves |
| Gold | -16 (badlands surface) | |
| Lapis | 0 | |
| Redstone/diamond | -59 | Diamonds need iron pickaxe or better, branch mining |
| Emerald | High mountains | Or villager trades |
| Ancient debris | Nether 15-16 | Diamond pickaxe, never exposed |

## Speedrun technique tradeoffs (bot applicability)
- Adopted: village opening looting, shield first, piglin pearl trading (with gold reserves), finding fortresses along the Z axis (fortresses generate in north-south bands), librarian Mending rerolls.
- Not adopted: lava-casting portals (precision/lava risk; mine obsidian instead, or bucket-casting only after a dedicated skill is verified), bed-bombing the dragon, MLG bucket, speedrun-style naked Nether entry (bot death cost = all gear lost + livestream interruption; robustness first).

## Applied / pending
Applied (existing task chains and rules cover these):
- Opening order, stone tools → bed → food thresholds (stage 0 task chain)
- Iron allocation order and shield (craftIronGear), ore heights (knowledge.json)
- Farm/animal pen/breeding/trading (farmStart/animalPen/breedAnimals/tradeVillager)
- Enchanting (enchantGear), Nether portal frame (buildNetherPortal)
Pending (new skills or allowlist expansion needed, develop in stage order):
1. Deep branch mining for diamonds (Y=-59) + enchanting table/bookshelf chain
2. Villager expansion: lectern reroll to lock Mending, curing zombie villagers, trading hall
3. Nether: fortress exploration, blazes, piglin trading, brewing, ancient debris
4. Stronghold location, dragon fight, End city
5. Wither/beacon, iron farm and other automation, challenge-advancement venues

## 2026-12-14 supplement (stage 0→1, most relevant when the bot is low-hp/no-food/no-iron)

Written into game-VM `knowledge.json` humanTechniques (12 categories, 75 entries, importedAt=2026-12-14; read at bot startup, memory seed syncs next restart — no livestream-interrupting restart for this knowledge update):
- **Campfire** (3 sticks + 1 coal/charcoal + 3 logs): cooks 4 at once, 30s each, zero fuel, no experience; first choice for batch meat cooking when coal is short. Don't step on it (it hurts).
- **Smoker** (furnace + 4 logs): food at 2x speed (5s each), same fuel per item as a furnace, about half the experience. **Blast furnace** (furnace + 5 iron + 3 smooth stone) smelts ores at 2x speed but costs 5 iron; don't make one before the iron priority order is complete.
- **Two-stage healing**: hunger 20 with saturation >0 → 1HP/0.5s; 18–19 → 1HP/4s; <18 no healing. At low health eat to 20 keeping saturation; don't stop at 18. Saturation drains before hunger and never exceeds current hunger.
- **Food values** (hunger/saturation): cooked steak/porkchop 8/12.8, cooked mutton/salmon 6/9.6, cooked chicken 6/7.2, bread 5/6; raw beef only 3/1.8. Sprint-jumping burns the most hunger; retreat walking at low hunger.
- **Bone-meal wheat**: moist farmland (water within 4 blocks) + light ≥9, replant immediately after harvest; with bones and seeds the bot can convert to bread fast.
- **Shield wind-up 0.25s** (5 ticks) before it works; shields block only the front 180°. Raise the shield before approaching skeletons. Axe mobs hitting a raised shield disable it for 5 seconds. deflect_arrow: after getting a shield, daytime hp≥15, block one skeleton arrow facing it.
- **Iron dead zone Y73–79** has almost no iron; exposed iron yield is not reduced, so scan cave-mouth/cliff exposed iron first, then dig down to Y16 branch mining; mountain band Y80+ peaks at 232.

## Sources
- Advancement overview and tree structure: https://minecraft.wiki/w/L , https://minespecs.com/blog/advancements-explained/ , https://minecraft.pl/en/advancements
- Survival opening-to-dragon route: https://regenerate-now.com/blog/news/minecraft-mastery-a-friendly-guide-from-spawn-to-dragon , https://www.insightsweave.com/entertainment/025.html , https://minecraft.wiki/w/Tutorials/Nomadic_experience
- Speedrun routes and techniques: https://minecraft.pl/en/guides/speedrun , https://minecraftwiki.wiki/guides/minecraft-speedrun-guide/
- Ore heights (1.21.4 data): https://chunkscan.com/ore-levels , https://theseedmap.com/ore-finder/
- Villager trading/cure discounts (1.20.2+ single-cure cap): https://minecraftnerds.com/mechanics/villager-trade-discounts-curing/ , https://gamertagmythras.com/blog/minecraft/minecraft-villager-trading-guide
- Nether fortress/bastion/ancient debris: https://playtested.guide/minecraft/guides/nether-guide/ , https://blockpedia.net/guides/netherite-guide
- Dragon fight: https://playtested.guide/minecraft/guides/ender-dragon/ , https://minecraftsa.co.za/guides/minecraft-ender-dragon-guide
- How Did We Get Here: https://Minecraft.wiki/w/Tutorial:Advancement_guide/How_Did_We_Get_Here%3F
- 2026-12-14 supplement: https://Minecraft.wiki/w/Cook , https://minecraft.wiki/w/Shield#Ominous , https://gamertagmythras.com/blog/minecraft/minecraft-food-hunger-guide , https://nixivt.com/blog/best-y-level-for-iron/ , https://www.minepedia.app/farms/wheat-farm/

## Opening basics course starterBase (2026-12-14 guide implementation)

Full research and sources: `<workspace>/minecraft/starter-base/guide.md` (official minecraft.net/help + community Minecraft Wiki; materials from recipe accounting).

- Order: logs → crafting table → wooden pickaxe (the only wooden tool) → stone pickaxe/stone axe/stone sword → same-color wool 3 + planks 3 bed → enclosed lit hut → sleep; no wool: seal the door + torches overnight first.
- Hut: 5×5, walls 3 high, flat roof, shell 71 blocks (walls 46 including door opening + roof 25), mixed cobblestone/dirt/planks; inside: crafting table/furnace/chest/bed/torches; wooden doors 6 planks = 3 doors.
- Full material set: crafting table/wooden pickaxe/stone pickaxe, axe, sword/furnace/bed/door/shield need 26 planks (7 logs), 16–17 cobblestone; with chest 35 planks (9 logs); in practice chop 10–16 logs, mine 32 cobblestone.
- First iron: shield (1 iron + 6 planks) → iron pickaxe +3 → iron chestplate +8 → leggings +7 → boots +4 → helmet +5; shield + pickaxe + full iron armor = 28 ingots total; iron sword after armor.
- Bot implementation: the `starterBase` skill persists in stages (flat site near trees avoiding water → stock 71 materials → walls → furniture/bed → roof → door → food backup into chest); main loop prioritizes it after stone tools, construction only in daytime at hp>=12, night shelter first; ensureBasics handles stone sword/axe/door/shield/iron-armor ordered crafting and equipping.

## Beginner tutorial reinforcement (2026-12-14, not repeating the existing 75 entries)
Report: `<workspace>/minecraft/beginner-guide/report-2026-12-14.md`.
- Boat: 5 same-species planks; make only with stone tools complete and plank surplus, keep on the hotbar. Water movement/escaping drowned: board first; autopilot awaiting verification.
- Bedside recovery kit: spare pickaxe/sword/axe/shield, food, 16 torches, 32 sealing blocks; death drops despawn in about 5 minutes — take the recovery kit first and corpse-run only when safe; lastDeath records position/deadline.
- Lighting audit: indoors/outdoors, doorway, roof, eaves, cave mouths, dark sides under trees; starterBase door torches are already programmed; perimeter fencing/spider lip is phase two.
- No full leather set: 24 leather for only 7 armor; make chestplate/hat as transition only from leather on hand; iron first.
- Not adopted: keepInventory/bonus chest/difficulty changes/pillar overnight/full leather armor.

## Charcoal bootstrap / light spawning / fishing backup (2026-12-14 01:58 guide search)
Situation: daytime hp20 food19, only 4 torches, no coal/charcoal, 9 logs, 1 furnace, no cooked food, 6/105 advancements.
Written into game-VM knowledge.json humanTechniques 13 categories/83 entries → 14/90 (importedAt=2026-12-14-guide0158, backup knowledge.json.bak-guide-20261214-0158; no restart for knowledge updates, seed syncs next restart).
- **Charcoal bootstrap**: furnace top slot logs (planks don't work), bottom slot burn planks/sticks first, after the first charcoal burn charcoal; 1 charcoal smelts 8 logs netting 7; 1 charcoal + 1 stick = 4 torches. Torches <16 with logs >=4 and a furnace: burn charcoal first, don't wait to mine coal (the bot main loop already has smeltGeneric charcoal logic; what was missing is planning knowledge). Save real coal for villager trades/coal blocks; daily use is charcoal.
- **Mobs spawn only at light 0** (1.18+; the old <=7 is outdated): torches emit light 14, spacing 10–12 blocks in mines/base prevents spawning and saves torches; lighting audits check only light-0 dark blocks.
- **Spawn distance rings**: no spawning within 24 blocks, random despawn 32–128, instant despawn >128; dark cave surfaces within 128 blocks of base occupy the mob cap — light and seal caves first.
- **Fishing backup** (new category fishingFood): 3 sticks + 2 string, wait 5–30s, reel 1–2s after the bobber sinks, 85/10/5 fish/junk/treasure (Mending books need open water 5×4×5), rain about 20% faster, sky cover doubles the wait. String goes to the bow first (3 string); make a rod only at string >=5, filling waits only, never slowing the main line.
Sources: https://minecraft.wiki/w/Charcoal , https://guide.astroworldmc.com/how-mob-spawning-works-minecraft , https://minecraft.wiki/w/Fishing

## Parallel action techniques (2026-12-14)

- Eat/switch items while moving: eating only slows, never stops; heal on the move. Switch tools while moving and act on arrival.
- Eat while surfacing: hold jump at the surface keeping the head above water while eating; low oxygen or head submerged: go ashore first, never eat underwater.
- No idle smelting waits: the furnace burns in the background while organizing inventory, placing torches, crafting torches/sticks/planks, equipping gear, scanning alertly, picking up drops, eating.
- Mining alertness: scan for hostiles while mining; stop and flee/fight on approach instead of reacting only when hit.
- Mutual exclusion: crafting/furnace/chest windows, drawing a bow, raising a shield, attacking, eating, and mining share the main hand/window — sequence them, never stack.

## Fuel batches / phantoms / weapon and iron-armor efficiency (2026-12-14 02:58 guide search)
Situation: daytime hp20 food20, 6/105 advancements, wooden pickaxe only, 6 cobblestone, goal mine 20 stone (stone→iron threshold).
Written into game-VM knowledge.json humanTechniques 15 categories/97 entries → 16/106 (new smeltingFuel category, importedAt=2026-12-14-guide0258, backup knowledge.json.bak-guide-20261214-0258; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Fuel-aligned batches**: coal/charcoal = 8 items, logs/planks = 1.5 (2 planks = 3), sticks = 0.5 (2 sticks = 1), wooden tools = 1 regardless of durability (burn the near-broken wooden pickaxe). With coal, fill 8 inputs in mixed batches (raw iron + raw meat + logs for charcoal); short of that, small plank batches; top up inputs while the furnace burns to use residual heat. Lava buckets (100) / coal blocks (80) suit only large batches.
- **Phantoms**: 3 game days (72000 ticks) without entering a bed or dying → spawn at night in the open above sea level and swoop. Entering a bed resets it (no full night needed); sleep at least every 3 nights. No spawning under roofs/underground.
- **Dawn mob sweep**: zombies/skeletons burn in sunlight (not in water/rain/helmet/shade); creepers/witches survive into daytime — sweep them first. Spiders are neutral in bright areas; don't provoke.
- **Stone axe vs stone sword**: axe 9 damage/1.25s cooldown DPS 7.2; sword 5 damage/0.625s DPS 8 + sweep. Axe first hit breaks shields, sustained fighting uses the sword; with only an axe, wait for full cooldown between swings (axe as weapon costs 2 durability/hit). Jump-crits +50% while falling, charge ≥84.8%, not sprinting, only on flat safe ground.
- **Iron armor efficiency**: chestplate 6 armor/8 iron > leggings 5/7 > boots 2/4 > helmet 2/5. Under 24 iron, wear chestplate + leggings first (15 iron = 11 armor); don't wait for the full set. Each armor point is about 4% reduction but big hits penetrate; shield first.
- **Falling**: no damage within 3 blocks, then 1HP/block, armor doesn't reduce it, 23 blocks kills at full health. Predicted fall damage ≥ hp-4 → detour/stairs/water/hay bale (-80%).
Sources: https://minecraft.wiki/w/Smelting?mobileaction=toggle_view_mobile , https://minecraft.wiki/w/Phantom , https://minecraft.wiki/w/Light#Block_light , https://minecraft.wiki/w/Stone_Axe , https://minecraft.pl/en/wiki/armor , https://minecraft.wiki/w/Haybale

## Animal food / same-color wool bed / iron vein follow-mining (2026-12-14 03:58 guide search)
Situation: daytime hp20 food14 saturation 0, stone tools complete, 12 torches, no food/no iron, queue starterBase→huntFood→getWoolBed, iron/coal ore nearby, 6/105 advancements.
Written into game-VM knowledge.json humanTechniques 16 categories/106 entries → 17/117 (new animalHusbandry category, importedAt=2026-12-14-guide0358, backup knowledge.json.bak-guide-20261214-0358; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Prey priority**: cows/pigs 1–3 raw meat > sheep 1–2 > chickens 1; babies drop no meat/wool — don't kill them. Raw chicken has 30% hunger effect — always cook it. Rotten flesh 80% hunger effect: only when out of food and safe, eat several at once (the effect doesn't stack).
- **Bed wool must match color** (planks may mix): chase one color only; white sheep are about 82%, prioritize them. 4 string = 1 wool as backup. Shears (2 iron) shear 1–3 wool and the sheep lives and regrows by grazing; killing gives only 1 wool. Few sheep/no bed: after the shield, shears for the bed may come before the iron pickaxe.
- **Keep breeding stock**: passive cap 10, spawn attempts about every 20 seconds (grass, light ≥9); killing out a local area refills slowly. Keep ≥2 adults per species, breed first then kill excess. Lure with held breeding food (cows/sheep wheat, pigs carrots/potatoes/beetroot, chickens seeds); breeding cooldown 5 minutes, babies grow in 20 minutes. Chickens lay eggs every 5–10 minutes; thrown eggs hatch 1/8.
- **Follow-mine whole iron veins**: veins generate in clusters (mountain veins up to 13); on finding 1, scan neighbors including diagonals up/down. Wooden/golden pickaxes drop nothing from iron — stone pickaxe or better required. Fortune III averages 2.2 raw iron/ore: mine the first set's ~28 iron immediately; record coordinates of excess large veins for a Fortune pickaxe. Giant iron veins Y-8 to -60 (thickest -28 to -40) with tuff + raw iron blocks (=9 raw iron); record deep sightings, don't chase specially.
- **Sleep check**: mobs within 8 blocks horizontally and 5 vertically of the bed (through walls counts) block sleeping; if sleep fails, check outside walls and caves under the bed. Don't put the bed against outer walls/cave walls. Clear weather sleepable tod12542–23459, thunderstorms sleepable in daytime; try sleeping once dusk reaches the window.
Sources: https://minecraft.wiki/w/Tutorials/Quick_ways_to_get_food , https://minecraft.wiki/w/Wool#Red , https://gamerespawned.com/blog/what-do-sheep-eat/ , https://minecraft.fandom.com/wiki/Bed , https://nixivt.com/blog/best-y-level-for-iron/ , https://minecraft.wiki/w/Tutorial:Mining/Ore_veins , https://minecraft.wiki/w/Food#Hunger , https://guide.astroworldmc.com/how-mob-spawning-works-minecraft , https://minecraft.pl/en/wiki/animals

## Emergency foraging / water survival / wandering trader (2026-12-14 04:58 guide search)
Situation: daytime hp10.5 food8 saturation 0, no food/no armor, 106 cobblestone, 13 torches, cod school 22 blocks away and a wandering trader 11 blocks away, 6/105 advancements.
Written into game-VM knowledge.json humanTechniques 17 categories/117 entries → 18/128 (new emergencyForaging category, importedAt=2026-12-14-guide0458, backup knowledge.json.bak-guide-20261214-0458; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Cod emergency food**: 3HP, one stone-sword hit, always drops 1 raw cod (5% bone meal), schools of 3–6; cooked cod 5/6. Fight only in shallow shore water, never chase into deep water. At food=8, eat 2 cooked cod to reach 18 for slow healing, 3 to reach 20 for fast healing; 1 alone doesn't heal.
- **Apple expected value**: oak/dark oak leaves drop apples at 0.5% (expect 200 leaves per apple, 4/2.4); pick up in passing only, never specially. Sweet berries 2/0.4 and dried kelp 1/0.6 are bottom-tier; don't detour.
- **Hunger/drowning limits**: food=0 drains 1HP per 4 seconds ignoring armor (stops at 10 on easy / 1 on normal / starves to death on hard; unknown difficulty = assume hard). Healing 1HP costs 6 exhaustion = sprinting 60 blocks / swimming 600; avoiding damage saves the most food. Underwater air 15 seconds, then -2HP/second; budget underwater tasks at ≤10 seconds before surfacing. Boats/bridges cross water with no hunger cost.
- **Wandering trader (1.21.4)**: 6 trades, sells only, never buys (buying is new in 1.21.5 — don't apply it), fixed emerald prices, no restocking, despawns after 40 loaded minutes, invisible at night. Early value is only the two leads (dropped when the trader/llamas die or separate), but hitting the trader makes llamas spit — don't touch it below hp15. Saplings 5 / nautilus shell 5 / slimeball 4 / glowstone 2: buy foreign-biome goods only with emerald surplus.
Sources: https://minecraft.wiki/w/Apple , https://minecraft.wiki/w/Food#Hunger , https://minecraft.wiki/w/Tutorials/Hunger_Management , https://minecraft.wiki/w/Raw_Cod , https://minecraft.wiki/w/Water#Appearance , https://minecraft.fandom.com/wiki/Wandering_Trader , https://minespecs.com/blog/wandering-trader-guide/

## Thunderstorms / drowned / tool merging / sheep area changes (2026-12-14 05:58 guide search)
Situation: daytime thunderstorm, hp20 food19, stone tools complete (stone pickaxe durability 35+129), 2 cooked steak, 15 torches, no bed/no iron, drowned 20 blocks away, sheep-finding/iron-mining/coal-mining just failed.
Written into game-VM knowledge.json humanTechniques 18 categories/128 entries → 19/139 (new stormDrownedRepair category, importedAt=2026-12-14-guide0558, backup knowledge.json.bak-guide-20261214-0558; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Thunderstorm daytime spawning**: sky light is suppressed and hostiles spawn in daytime at block light 0; zombies/skeletons don't burn in rain. Thunderstorms last about 3–13 minutes — return to shelter to smelt/craft; with a bed, sleep through at any time. Lightning deals 5HP + ignition; a lightning rod (3 copper) attracts strikes within 32 blocks against fires (install with copper surplus).
- **Lightning conversion radius 3 blocks**: creeper → charged creeper, keep away; villager → witch, keep villagers indoors first. **Skeleton trap horses** become 4 enchanted-bow riders within 10 blocks; without shield/iron armor, detour and wait 15 minutes for despawn.
- **Drowned day/night**: on sunny days they attack only targets in water; land is safe — don't enter water to fight them. At night/in thunderstorms they come ashore. Tridents: 6.25% carry × 8.5% drop ≈ 1 per 188; don't farm early. Trident holders throw about every 2 seconds; open 10 blocks / go ashore / raise shield.
- **Tool merging**: two same-type tools in the crafting grid merge free with a +5%-of-max bonus, losing all enchantments. If remaining + bonus exceeds the cap, merging wastes — don't (stone pickaxes 35+129=170 capped at 131 wastes 39; keep as separate spares, merge only when both are <60). No grindstone/anvil for stone tools early.
- **Sheep area changes**: grass blocks, light ≥9, 2 blocks clear above, groups of 2–4; plains/meadows/forest best, none in deserts/badlands. No sheep nearby: head toward unexplored grassland in new chunks, no circling in place. Pen floors keep grass blocks; sheared sheep regrow wool only by grazing.
Sources: https://minecraft.wiki/w/Tutorial:Thunderstorm_survival , https://Minecraft.wiki/w/Storm , https://chunkscan.com/drowned , https://gamertagmythras.com/blog/minecraft/minecraft-trident-guide , https://gamerespawned.com/blog/how-to-repair-tools-bow-trident/ , https://anvilcalc.com/guides/how-to-repair-items , https://minecraft.wiki/w/Sheep

## Respawn rebuilding / daytime budget / birch / creeper fuse (2026-12-14 06:58 guide search)
Situation: just respawned, daytime tod about 7400, hp16 food17, wooden pickaxe only + 6 birch logs/5 planks/6 sticks/8 dirt, no food/no bed/no torches, queue gatherWood→mineStone→craftChain→huntFood, 6/105 advancements, 21 deaths.
Written into game-VM knowledge.json humanTechniques 19 categories/139 entries → 20/150 (new respawnDayBudget category, importedAt=2026-12-14-guide0658, backup knowledge.json.bak-guide-20261214-0658; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Daytime budget formula**: tod12000 sunset, 12542 sleepable, 13188 surface spawning, 23460 undead burn; minutes left = (12542-tod)/1200. tod≥9000: no new exploration. ≥10500: return to shelter/seal in.
- **Upgrade before bulk**: wooden tools speed 2/durability 59, stone 4/131. Mine 3 cobblestone for a stone pickaxe first; don't bulk-mine 20 with wood. Logs: bare hand 3s / wooden axe 1.5 / stone axe 0.75; chopping with a pickaxe = bare-hand speed plus durability waste.
- **Stand still to mine**: feet off ground is 5x slower, head underwater another 5x, floating in water 25x slower. Land/go ashore before mining.
- **Birch**: leaves drop no apples (only oak/dark oak 0.5%), saplings 5%/sticks 2%, leaves decay only >6 blocks from logs — miss one trunk block and the whole canopy stays. Natural bee nests about 0.2%; don't break them bare-handed.
- **Creepers**: within 3 blocks, 1.5s fuse needs full line of sight; opening 7 blocks / breaking line of sight / sprint knockback cancels it. Normal point-blank 43 damage; a raised shield facing it blocks fully. Never fight at the bed/chest/door.
- **Doors and storage**: hard-mode zombies break wooden doors (unknown = assume hard): fence gates / a 1-block trench before the door / cobblestone blocking inside at night, pressure plates inside only. Barrels (6 planks + 2 slabs, 27 slots) open even with a block above — better than chests in a hut (fisherman workstation/piglin note).
- **Experience**: death drops only 7×level, capped at 100 points, the rest vanishes; spend before adventuring at ≥15 levels. Furnace experience is claimed only by manually taking the output.
- **Rebuild timebox**: first daytime only wood→stone tools→furnace→food→shelter; craft from materials on hand before over-gathering; bed/iron on day two or in passing.
Sources: https://minecraft.pl/en/news/how-long-is-a-day-and-night-in-minecraft-the-day-cycle-in-minutes , https://minecraft.wiki/w/Durability , https://minecraft.wiki/w/Break , https://Minecraft.wiki/w/Tree_farming , https://theminecraftwiki.com/wiki/creeper/ , https://minecraft.wiki/w/Tutorials/Safe_Home , https://minecraft.wiki/w/Barrel , https://Minecraft.wiki/w/XP

## Night sealing-in and staircase iron-mining prep (2026-12-14 07:58 guide search)
Situation: sealed in at night waiting, hp20 food20, stone tools complete, 10 birch logs/35 cobblestone/33 dirt/1 furnace/9 sticks, no torches/no coal/no food, bed 122 blocks away, queue nightShelter→staircaseMine (iron at dawn). The log shows "no torches and missing coal coal=0" — what's missing is applying the charcoal path, not materials.
Written into game-VM knowledge.json humanTechniques 20 categories/150 entries → 21/161 (new nightMinePrep category, importedAt=2026-12-14-guide0758, backup knowledge.json.bak-guide-20261214-0758; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Don't idle at night**: burn 2 logs in the cave → 2 charcoal = 8 torches (no suffocation mechanic in a sealed small cave with a furnace), or start a 1x2 staircase mine directly from inside the shelter, turning night progress into dawn iron progress. Retrieve the furnace when leaving.
- **Sealed-cave spawn conditions**: light 0 + solid floor + 2 blocks clear above + >24 blocks from the player. A self-occupied small cave inside the exclusion ring is safe; expanding a dark tunnel >24 blocks spawns mobs behind you — torch every 10-12 blocks or seal segments.
- **Staircase geometry**: 1 wide 2 high, 1 forward 1 down, dig head-height first to see, then foot-height. Y71→Y16 is 55 steps, about 110 blocks; torches on the right wall going down, left wall coming back; mark the main path at forks with a distinctive block.
- **Y16 branches**: branch spacing 2-3 blocks. Cave exposed ore is faster, but without a shield enter only short cave-mouth segments. Smelt raw iron in batches on return: 1st iron shield, 2-4 iron pickaxe; don't wait to accumulate.
- **Dawn cave exit**: creepers/spiders/witches don't burn. Don't dig out the ceiling seal; side-dig a ramp or open 1 block to peek, and exit about 1 minute after dawn.
- **Birch saplings**: by the base, spacing 2-3 blocks, 6 blocks clear above, light ≥9 grows naturally; bone-mealing trees averages 4.4 per tree — early bone meal goes to wheat first.
Sources: https://minecraft.wiki/w/Tutorial:Mining , https://minecraft.wiki/w/Tutorials/Shelter_Types , https://gamerespawned.com/blog/where-to-find-iron/ , https://guideworlds.com/guides/minecraft-survival-first-base-to-iron , https://cakehosting.net/en/blog/how-to-build-a-tree-farm

## Hunting execution and penning traps (2026-12-14 08:58 guide search)
Situation: daytime tod6496, hp20 food20, stone tools complete, 61 cobblestone/15 planks/1 boat/1 furnace/3 doors/3 fences, no food/no torches/no iron/no bed, queue starterBase→huntFood→getWoolBed, starterBase failing for no sheep nearby, huntFood success rate 10.7%.
Written into game-VM knowledge.json humanTechniques 21 categories/161 entries → 22/172 (new huntExecutionTrap category, importedAt=2026-12-14-guide0858, backup knowledge.json.bak-guide-20261214-0858; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Hits to kill**: cows/pigs 10HP, sheep 8HP, chickens 4HP. Stone sword 5 damage at full charge: cows/pigs/sheep 2 hits, chickens 1. Stone axe 9 damage kills sheep in 1; jump-crit 13.5 kills cows/pigs in 1. Wait for full charge (stone sword 0.625s/stone axe 1.25s) + the target's 0.5s invulnerability; spam-clicking discounts damage, takes more hits, and lets animals run farther.
- **Panic affects only the hit animal**: in vanilla the rest of the herd stays calm. Lock onto 1 animal, finish it, then switch. If you can't catch up, stop and let it calm down; no long sprint chases.
- **Stone sword sweep hurts herds**: a grounded sword hit at charge ≥84.8% deals 1 damage + knockback to mobs within 1 block around; swept animals panic and scatter too. In dense herds use a stone axe (no sweep) or lure the target 2 blocks from the group before using the sword.
- **Don't sprint-attack while hunting** (extra knockback launches animals / knocks them off cliffs into water, losing drops). Attack walking, positioned between the animal and cliffs/water, knockback toward walls/slopes/fence corners; cornering beats chasing.
- **Boat trap** (birch_boat on hand): an empty boat beside you absorbs animals pushed/lured into its side; they cannot leave on their own, take no knockback, and in Java never despawn or count toward caps. A boat the player is riding cannot absorb mobs. Break boats by hand (a >4-damage tool one-shots the boat and may hurt the animal). Trap same-color sheep until shears, or breeding stock/villagers.
- **Pen fences/cobblestone walls**: collision height 1.5 blocks, unjumpable. Fences 4 planks + 2 sticks = 3, fence gate 4 sticks + 2 planks = 1, cobblestone walls 6 cobblestone = 6 (cheaper with cobblestone surplus). A 5×5 pen = 15 walls/fences + 1 gate; keep grass blocks + lighting inside.
- **Lure distance**: cows/sheep follow held wheat from about 6 blocks and stop at ≥10 blocks away (Java); switching items or being attacked also stops them. Walk backward slowly, look back to confirm, open the gate, enter the pen, close it immediately.
- **Find animals in new chunks**: passive cap 10, spawn attempts every 400 ticks, spawned animals never despawn so the cap stays full; a killed-out old area barely refills. Walk straight toward unexplored grassland in new chunks; record searched coordinates, no circling.
Sources: https://minecraft.fandom.com/wiki/Boat , https://minecraft.wiki/w/Stone_Sword , https://minecraft.wiki/w/Knockback_(mechanic) , https://minecraft.wiki/w/Combat , https://minecraft.wiki/w/Cow , https://minecraft.wiki/w/Fence_Gate , https://Minecraft.wiki/w/Cobblestone_Wall , https://mossbackstudio.com/tools/minecraft-mob-spawning-calculator/

## Beginner basics reinforcement (2026-12-14 09:51, user asked to learn more beginner basics)
Deduplicated against the existing 22 categories/172 entries, adding beginnerCommonSense 11 entries: humanTechniques 22 categories/172 → 23/183 (importedAt=2026-12-14-beginner0951, backup knowledge.json.bak-beginner-20261214-0951). Already covered, not repeated: first-day order, tool order, food healing, bed wool, shelter sealing-in, iron at Y16/dead zone, torches/light 0, never dig straight down, death 5 minutes, recovery kit.
New gaps: coordinate axes and anchors (X east, Z south, sunrise east), carried workstation kit and retrieval, chest-store rhythm and keep-amounts, at least 6 free inventory slots, material yields and keeping 2 logs for charcoal, drops only with the right tool and spares at durability <=20, sneak-placing against interactive blocks and gravity blocks, cactus/sweet berry/powder snow/magma block/campfire environmental damage, clicking the bed in daytime to set respawn and standing space by the bed, death-drop timers running only in loaded chunks, return-trip resource triggers.
Skill logic BEGINNER_BASICS_V1: state.beginner exposes anchors/carried kit/free slots/excess supplies/durability/nextBasicAction each round; at night without a stone pickaxe, don't schedule staircaseMine — switch to the dawn rebuild chain; inventory ≤6 free → chest-store/organize first; ensureBasics keeps 2 logs unconverted to planks.
Sources: https://www.minecraft.net/en-us/article/how-survive-your-first-day , https://minecraft.wiki/w/Tutorial:Beginner%27s_guide , https://minecraft.wiki/w/Tutorial:Navigation , https://minecraft.wiki/w/Tutorial:Tips_and_tricks , https://minecraft.wiki/w/Pick_up

## Finding villages and farming self-sufficiency (2026-12-14 09:58 guide search)
Situation: daytime tod6235, hp19.2 food15, stone tools complete, no food/torches/bed/iron, inventory only 1 log/7 planks/10 sticks/3 doors, queue starterBase→huntFood→getWoolBed, starterBase failing for no sheep nearby.
Written into game-VM knowledge.json humanTechniques 23 categories/183 entries → 24/194 (new villageSearchFarm category, importedAt=2026-12-14-guide0958, backup knowledge.json.bak-guide-20261214-0958; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Village biomes**: Java 1.21.4 generates villages only in plains/meadows/desert/savanna/taiga/snowy plains. No villages in forests/swamps/mountains. No sheep and no food: head straight across open flatland to a new area; a village solves bed/food/crops at once.
- **Grid**: one attempt per 34×34 chunks (544 blocks), spacing ≥8 chunks, only in eligible biomes. Walk straight through new chunks; never circle old ones.
- **Scanning**: from high ground/riverbanks look for dirt paths, flat roofs, bells, farms, hay bales and other straight-line features. On entering a village: sleep in a bed to set respawn → harvest crops/hay bales (9 wheat = 3 bread) → keep carrot/potato seed stock; don't strip all villager beds and workstations.
- **Crop yields**: carrots/potatoes are their own seeds, mature yield about 2–5, keep 1 to replant; baked potatoes 5/6, always bake. Wheat seeds from grass 1/8; mature wheat 1 + 1–4 seeds. Beetroot bone-meals poorly, lowest priority.
- **9×9 field**: 1 water block in the center moistens 4 blocks horizontally; cover it with a slab against trampling. Light ≥9 with torches extends growth at night; growth only in loaded chunks, so build fields by the base. Same-crop neighbors halve growth — plant in alternating rows. Jump-landing tramples farmland; walk the field paths.
- **Closed loop**: 1 bone = 3 bone meal advancing 2–5 stages (except beetroot); a composter (7 wooden slabs) turns excess seeds into bone meal and doubles as the farmer workstation. Food self-sufficient (cooked food ≥10 + stable field supply) → back to the main line; farming only fills waits.
Sources: https://theseedmap.com/find/village/ , https://www.seeds.gg/village-finder , https://minecraft.wiki/w/Crop_farm , https://www.insightsweave.com/entertainment/035.html

## Human player opening behavior (2026-12-14)
Gap analysis: the bot scheduled house-building before bed/food/village, starterBase retried 49 times with no sheep, no time checkpoints, in-passing opportunities ignored. Fix HUMAN_OPENING_V1: state.humanOpening decision tree, no house-building in the afternoon without bed/food, sheep within 48 blocks → bed first, ≥3 repeated failures abandon sunk costs and change area, construction only in the morning.
Human timeline: scan opportunities → 4 logs, wooden pickaxe → stone tools, furnace → sheep bed, food, torches → chest storage, small shelter → dusk sleep/seal in and mine iron → iron shield. Village = bed + bread + crops shortcut without house-by-house looting; from speedrunning take only the minimal kit and area-change decisiveness, not world resets/straight-down digging/iron-golem-killing risks.
Sources: https://playtested.guide/minecraft/guides/first-day/ , https://oggo.gg/guides/minecraft-survival-first-10-days-beginner-guide , https://minecraft.fandom.com/wiki/Tutorials/Speedrun , https://minecraft.how/blog/post/minecraft-speedrun-guide

## Regular completion orientation (2026-12-14, replaces the speedrun opening)
Regular players don't race: safe base, food farm, storage backup, iron armor/enchanting, and death avoidance outrank rushing progress. Milestone settlement: base → food self-sufficiency → iron shield/armor → diamond/enchanting → Nether blaze rods → Eyes of Ender → dragon fight. Before each expedition leg, check health/food/torches/gear/backup/return route; return to base at dusk. knowledge humanOpening rewritten as 13 regular rules (25 categories, 207 entries).

## Water self-rescue / shipwreck treasure / stew healing (2026-12-14 11:58 guide search)
Situation: daytime tod6481, hp8.7 food14 saturation 0, no food, 2 torches, 31 cobblestone, stone tools complete, self-rescuing ashore from water, cod and underwater chests nearby, base about 122 blocks / bed about 240 blocks away, queue returnBase→eat (no food, certain failure)→organizeInventory, 6/105 advancements.
Written into game-VM knowledge.json humanTechniques 25 categories/207 entries → 26/218 (new waterEscapeShipwreck category, importedAt=2026-12-14-guide1158, backup knowledge.json.bak-guide-20261214-1158; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Sprint-swimming**: surface swim 2.2 blocks/s, sprint-swim 3.92 (hunger >6), direction from view: look up + jump surfaces fastest, look down + sneak dives fastest. Upstream can slow to 0.39; swim straight to the nearest shallows, pillar cobblestone steps up steep banks.
- **Low-health long return**: food<18 doesn't heal. With base/bed 100+ blocks away, gather food nearby to 18/20 before walking back (walking costs no hunger). A queue eat with no food certainly fails — huntFood/cookFood or open a supply chest first.
- **Bubble columns**: soul-sand up-columns allow breathing and emergency surfacing; magma-block down-columns pull you into wrecks — avoid them; sneak on magma blocks against burns.
- **Shipwreck three chests**: supply (food/coal/leather armor), treasure (iron ingots/nuggets almost guaranteed + emeralds/lapis/gold), map (always a treasure map). Missing sections mean missing chests — check the whole ship. Dive threshold hp≥15, food≥18, daytime, no drowned; at low health just record coordinates.
- **Buried treasure**: when the map marker overlaps the red X, it's a few blocks directly below; always a Heart of the Sea + often iron/gold/diamonds. Staircase side-dig against sand/gravel collapse. Dolphins fed raw fish lead to shipwrecks/ruins; don't feed them when food is tight.
- **Suspicious stew**: bowl + red/brown mushrooms + flower. Dandelion/blue orchid versions restore about 13 hunger total, filling up for fast healing; oxeye daisy version gives 8s regeneration, about 3HP. Shipwreck stew effects are random — don't gamble at low health; most other flowers are negative.
Sources: https://minecraft.wiki/w/Swimming , https://minecraft.fandom.com/wiki/Bubble_Column , https://minecraft.1337wiki.com/shipwreck/ , https://minecraft.bd/structures/shipwreck/ , https://minecraft.wiki/w/Tutorials/Hunger_Management , https://minecraft.fandom.com/wiki/Suspicious_Stew

## Near-death triage (2026-12-14 12:58 guide search)
Situation: daytime tod6037, hp0.67 food11 saturation 0, no food/no pickaxe/no armor, 32 cobblestone/stone sword, axe, hoe/furnace/chest, at (38,73,883) on a cliff edge (water Y57-59, iron Y59 and coal Y64 below the cliff), no hostiles nearby, queue returnBase→eat (no food)→organizeInventory, 6/105 advancements, 39 deaths.
Written into game-VM knowledge.json humanTechniques 26 categories/218 entries → 27/229 (new criticalHpTriage category, importedAt=2026-12-14-guide1258, backup knowledge.json.bak-guide-20261214-1258; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Triage thresholds**: hp<8 stop explore/mining/combat/cliff descents — only seal a chest + flat-ground foraging + healing. hp8–14 flat ground near shelter. hp≥15 with food≥18 resumes the main line.
- **One-hit kills**: at hp<2 unarmored, zombies (Normal 3HP), skeleton arrows (3–5HP), cactus/sweet berries/magma blocks/campfires (about 1–2HP/s), and suffocation (2HP/s) all kill in one hit/second. Stay 16+ blocks from hostiles.
- **Drops**: no damage within 3 blocks, 1HP/block from the 4th; at hp<1 a 4-block fall kills. Each step drop ≤1 preferred, never >3; pillar cobblestone stairs down block by block; sneak the whole way at cliff edges (won't walk off edges ≥5/8 block, detection shrinks 80%).
- **Sealed box > pillar**: a 2-high roofed small space blocks spider climbing/skeleton shots/creeper base explosions. No gravel roofs, no block at head level.
- **Store before moving**: at hp<2 far from bed, place a chest and store valuables first, forage light, record coordinates; death then loses only the light kit.
- **Healing math**: food11 needs +7 to 18 (slow heal 1HP/4s), +9 to 20 + saturation (fast heal 1HP/0.5s). hp<1→15 is about 14HP, slow healing about 56 seconds and burns hunger — prepare 1 extra portion to top up. Sleeping doesn't heal. food≤6 can't sprint; keep >6 as escape reserve; walk, don't sprint-jump.
- **Foraging order / no pickaxe**: only flat-ground passive animals/shallow-water cod/in-passing apples; abandon prey fleeing toward cliffs/water. Record cliff-below iron/coal coordinates and return after healing.
Sources: https://guide.astroworldmc.com/how-to-survive-a-long-fall , https://minecraft.wiki/w/Food#Starvation , https://minecraft.wiki/w/Zombie#Leader , https://minecraft.wiki/w/Skeleton , https://minecraft.fandom.com/wiki/Sneaking , https://minecraft.wiki/w/Tutorial:Mob_grinder

## Death recovery and drowned disengagement (2026-12-14 13:58 guide search)
Situation: just killed by a drowned (death point 35,62,828), respawned empty-inventory (-7,77,830) chopping trees, hp20 food20, daytime tod about 6000, 6/105 advancements, queue gatherWood→craftChain→mineStone.
Written into game-VM knowledge.json humanTechniques 27 categories/229 entries → 28/240 (new deathRecoveryDrowned category, importedAt=2026-12-14-guide1358, backup knowledge.json.bak-guide-20261214-1358; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Daytime drowned head rule (Java)**: tridentless drowned attack in daytime only when the player is in water/head submerged, ignoring players on land and in boats. Disengage by getting the head out of water and sprint-swimming ashore/boarding a boat; don't dive to escape or turn and fight in water. Trident holders are neutral in daytime and don't attack first.
- **Damage rhythm**: melee about 2.5HP/hit (Normal, unarmored, measured); full health survives 8 hits. Fight drowned only from shore 1 block up, knocking them back into water; stone sword 4 hits. No fighting in water; ≥2 drowned → retreat.
- **Drop recovery**: 6000 ticks = 5 minutes to despawn (loaded-chunk timer; experience orbs too). Death point within about 200 blocks, daytime, safe, empty inventory: run straight there without making tools first. Priority tools/shield/armor > food > torches/bed > ores > bulk. Search downstream for water drops.
- **Respawn invalidation**: bed destroyed/bedside space blocked → back to world spawn. Keep 2 blocks of clear height and a standing block around the bed; click the bed to confirm before expeditions. Compasses point to world spawn, not the bed; don't make one early.
- **Breaking death loops**: 2 deaths from the same cause blocks that route/waters — change area. Empty-inventory full-health respawn: recover first (within the limit), otherwise the minimal rebuild chain. Before waterside activity, confirm the landing point and boat position.
Sources: https://wiki.sasgaming.net/index.php?title=Minecraft:Drowned&diff=245023&oldid=189073 , https://www.fumora.net/lab/minecraft-paper-item-merge-and-despawn-tuning , https://minebuildr.com/blog/how-to-make-a-bed-in-minecraft

## Food core, always on (2026-12-14)
- The target is not "some raw meat" but 8 cooked food carried + 16 in chest. Below threshold, collectFood first: cook, chest-adjust, hunt, gather, fish, farm, livestock, store. Farm/animal pen build gradually even before food targets are met; don't wait for iron armor.
- Hunt adults only, cows/pigs first, keep at least 2 breeding stock per species; only when carried cooked food <2 in an emergency may hunting go down to 1 left, never zero. Seed reserves wheat_seeds4/carrot2/potato2/beetroot_seeds2; keep 4 wheat for breeding.
- Before iron mining, check state.foodReserve: cooked food >=4, or hunger >=16 with cooked food >=2, for a short dig; deep mining/expeditions need 8+16. Food unmet: don't schedule mineIron/staircaseMine; restock first.

- **Night risk definition NIGHT_RISK_V1 (2026-12-14, user: risk exists only if mobs can spawn)**: no dusk-clock cutoff. First surface hostile spawns: clear tod13188, rain 12969, thunderstorm 12648; last spawns: clear 22812 / rain 23031 / thunderstorm 23352. Dusk light is safe to keep working; judge only by distance back to bed/shelter plus sealing-in lead time (`state.nightRisk.level=dusk/return/spawn/hostile`, `secondsToSpawn`, `leadSeconds`). Underground/shadowed blocks with block light 0 and internal light <=7 are a spawn risk even in daytime; torch block light >0 means no spawn underfoot; nearby hostiles <=16 or low health move the deadline earlier. Only in true spawn darkness, act by tier: sleep if there is a bed, tier2 lit-base work, tier3 limited night travel, otherwise seal in.

## Beginner regular opening (2026-12-14 BEGINNER_VIDEO_OPENING_V1)
Rhythm: stone tools → 4 cooked food carried → in-passing sheep bed/small shelter → chest → small base with walls, door, lighting → full 8+16 food stock → batch iron mining with chest storage. Bed/crafting table/furnace/chest/torches cluster: function first, expansion later. No sheep: no night sheep hunts. Barren spawn: change life-loop area in daytime. Death: simplified rebuild first, no long corpse-runs retracing failed routes. Sources: The Count, Trail & Error Dad, MrBini, Minecraft.net first day/night and regular three-day guides; see beginner-video-opening/report-2026-12-14.md. No verbatim copying.

## Cave exposed ore and collapse/water hazards (2026-12-14 15:58 guide search)
Situation: daytime tod6575 but underground dark (localDark/spawnableHere), hp18 food13, no cooked food, stone tools complete, exposed coal (29,59-60,812) and iron (2,62-63,802) nearby, queue collectFood→farmStart→animalPen, 7/105 advancements (smelt_iron unlocked).
Written into game-VM knowledge.json humanTechniques 29 categories/252 entries → 30/263 (new caveOreHazards category, importedAt=2026-12-14-guide1558, backup knowledge.json.bak-guide-20261214-1558; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Daytime underground light 0 still spawns**: daytime tod doesn't make dark caves safe. Light/seal segments before mining; sealing an unlit side passage behind you 2 blocks high beats lighting everything.
- **Exposed-ore short-dig threshold**: no cooked food / food<14: mine only exposed ore in line of sight in the lit exit zone, about a 2-minute timebox, then return to the surface for food. Food below threshold: no cave expeditions.
- **Coal vein follow-mining**: coal veins reach 37 ores; exposed generation is halved, follow-mine 1-2 blocks into walls. 1 coal = 4 torches / smelts 8; early game stop at about 16 coal.
- **Gravel torch method**: a torch under a gravel column shatters the whole column into drops. If buried, dig sideways, never up; suffocation 1HP/0.5s. Add a stone shovel to the cave kit.
- **Drip warnings**: blue drips from the ceiling = water above, red drips = lava above. Don't dig directly overhead; side-dig with sealing blocks ready.
- **Aquifer waterline stop**: in flooded passages confirm the retreat route before detouring/bridging/sealing the source. Pillar a platform under waterside ore to catch drops against washing away/into lava.
- **Dripstone kills both ways**: a falling ceiling column deals about 6HP/block, capped 40HP; don't dig supports standing directly under it. Stalagmite fall distance doubles, about 11 blocks lethal; flatten paths before walking.
- **Large caverns/retreat**: light the surroundings and seal side passages first, clear one branch at a time, sneak with railings at cliff edges. Torches <8 / cooked food out / enough raw iron for the next batch / hp<15: retreat along the main path to smelt and store.
Sources: https://Minecraft.wiki/w/Tutorials/Exploring_caverns , https://minecraft.wiki/w/Coal_Ore , https://Minecraft.wiki/w/Pointed_Dripstone?oldid=3787024 , https://minespecs.com/blog/common-beginner-mistakes/ , https://www.cloudspress.com/minecraft-caves-guide-types-dangers-and-best-finds/

## Rainy-day work and early ranged/ladder transport (2026-12-14 16:58 guide search)
Situation: daytime rain tod6496, hp20 food19, stone tools complete, inventory 1 flint/1 gravel/29 cobblestone, no cooked food/no bed/no torches, coal (33-35,64,875) and iron (29-30,58-59,885-886) nearby, 7/105 advancements (state advancement read error shows 0; go by the earlier 7).
Written into game-VM knowledge.json humanTechniques 30 categories/263 entries → 31/274 (new rainBowLadder category, importedAt=2026-12-14-guide1658, backup knowledge.json.bak-guide-20261214-1658; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Ordinary rain ≠ thunderstorm**: daytime rain light about 12, no new surface spawns, work near base is fine. Zombies/skeletons don't burn in rain, drowned can come ashore and chase in rain, spawning starts earlier at tod12969. Farmland auto-moistens, fishing is faster, campfires don't go out in rain, endermen take rain damage and teleport randomly — don't chase them.
- **Flint/string allocation**: keep 1 flint first (4 arrows / fletching table needs 2 plus villagers / flint and steel is Nether stage). Gravel drops flint at 10% and can be re-placed and re-mined. String goes to the bow first (3 string + 3 sticks; spiders drop 0-2 string, average 1, about 3 spiders), then fishing rod/scaffolding.
- **Arrow economy and bows**: 1 flint + 1 stick + 1 feather = 4 arrows; skeletons drop 0-2 arrows; your own missed arrows are retrievable. Full draw 1s for 6-11 damage, average about 9; quick release 1 damage is waste. Drawing slows movement to sneak speed. Fletcher: 32 sticks = 1 emerald, 1 emerald = 16 arrows; with a reachable village, buying arrows beats making them (trade allowlist not yet expanded — record coordinates only).
- **Ladder transport**: 7 sticks = 3 ladders against solid sides; 1x1 shafts are climbable; a trapdoor at the shaft mouth facing the same way is climbable and blocks mobs. Don't dig shafts straight down; staircase first to confirm what's below. Until bot ladder-climbing is tested, keep the staircase backup. Staircases explore exposed ore, ladders are fixed commutes, scaffolding is temporary building.
- **Order**: with no cooked food/bed/torches, rainy days go coal → torches, food, bed first; the bow is in-passing profit after shield and food thresholds.
Sources: https://minecraft.wiki/w/Rain , https://minecraft.wiki/w/Bow , https://minecraft.wiki/w/Flint , https://minecraft.wiki/w/Ladder , https://champbop.com/minecraft/fletcher-villager-trades-in-minecraft/

## Wooden axe exception / pigs and oak saplings (2026-12-14 17:58 guide search)
Situation: daytime rain tod6574, hp20 food20 saturation 3, wooden pickaxe only, inventory 5 birch logs/6 planks/11 sticks/7 dirt/1 chest/1 oak sapling, no cooked food/no bed/no torches, pigs 5.2 blocks away (3 total), chickens 22.9, sheep 40, iron ore (-22,66,919), coal ore (-33,80,906), pig-hunting goal queue collectFood→mineStone→craftChain, 7/105 advancements.
Written into game-VM knowledge.json humanTechniques 31 categories/274 entries → 32/285 (new woodenWeaponPigOak category, importedAt=2026-12-14-guide1758, backup knowledge.json.bak-guide-20261214-1758; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Wooden axe exception**: the exception to the wooden-pickaxe-only rule — no stone weapon, prey ≤16 blocks, planks ≥3 + sticks ≥2 + reachable crafting table: make a wooden axe first (7 damage/1.25s, pig 10HP in two hits, also chops trees). No wooden sword (4 damage, three hits + sweep startles the herd). Bare hands 1 damage / wooden pickaxe 2 damage hunting always loses prey and wastes pickaxe durability.
- **Pig value**: drops 1–3 raw porkchops; cooked porkchop 8/12.8 is top-tier. Of 3 nearby pigs, hunt at most 1, keep 2 breeding stock. Pigs follow only carrots/potatoes/beetroot (follow about 6 blocks, lose at >10; poisonous potatoes can't feed them). Without crops they can't be lured — boat trap or record coordinates.
- **Oak saplings**: plant on grass/dirt by the base, light ≥9, 5 blocks of 3x3 clearance above, spacing 4–5 blocks. Oak leaves: 5% saplings, 0.5% apples; birch has no apples but chops easily. Replant after chopping. Bone-mealing saplings 45%/stage; wheat first.
- **Order**: wooden axe pig hunt → 3 cobblestone stone pickaxe → coal torches/iron (wooden pickaxe on iron drops nothing — record coordinates first). Rainy afternoon tod≥9000: no new exploration. Campfires don't go out in rain; cook the porkchops.
Sources: https://minecraft.wiki/w/Wooden_Axe , https://gamerespawned.com/blog/what-do-pigs-eat/ , https://www.minerank.com/blog/pig-breeding , https://champbop.com/minecraft/how-to-build-a-tree-farm-in-minecraft/ , https://www.minepedia.app/farms/tree-farm/

## Spider string and cow wheat (2026-12-14 18:58 guide search)
Situation: daytime tod6710, hp20 food14, stone tools complete, 4 wheat seeds/stone hoe/2 oak saplings, no cooked food/no bed/no torches/no iron, cows 17 blocks and a spider 13 blocks away, iron/coal below the cliff, queue organizeInventory→explore (find sheep)→collectFood→mineIron, 7/105 advancements.
Written into game-VM knowledge.json humanTechniques 32 categories/285 entries → 33/296 (new spiderStringCowWheat category, importedAt=2026-12-14-guide1858, backup knowledge.json.bak-guide-20261214-1858; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Spiders by light**: >=12 neutral, <=11 hostile chasing 16 blocks; don't burn in daytime, turn hostile at dusk — clear bedside daytime spiders before night. Attacking provokes counterattack; 16HP, stone sword 4 hits/stone axe 2; fight only at hp>=15 on flat ground.
- **String is not a bed shortcut**: drops 0-2, average 1; 4 string = 1 white wool, a bed needs 12 string ≈ 12 spiders. String priority bow 3 > fishing rod 2 > wool. Keep spider eyes for brewing, don't eat them. Spiders climb walls and fit 1-block gaps; add an outward lip on wall tops and seal cave roofs.
- **Cow wheat distinction**: cows drop 1-3 beef / 0-2 leather; cooked steak is top-tier, leather is kept for books. They follow wheat only, not wheat seeds (follow 6, lose at 10); seeds alone can't lure or breed cows. Milk needs a 3-iron bucket, clears effects, no hunger; after shield and iron pickaxe.
- **On-site small field**: seeds + hoe + moisture from water within 4 blocks + light >=9, planted by the base/return path to unlock plant_seed; distant wild fields don't grow unloaded. Mature: 1 wheat + 1-4 seeds; 3 wheat = bread. Replant and keep seed; jump-landing tramples farmland; rain doesn't moisten.
- **Afternoon order**: at tod6700 food14 with no cooked food/bed/torches, hunt cows + mine coal for torches before changing area for sheep; explore after collectFood/mineCoal; tod>=9000 stop exploring; cliff-below ore: staircase down, coal before iron, first iron to shield.
Sources: https://minecraft.wiki/w/Spider , https://minecraft.wiki/w/Cow , https://Minecraft.wiki/w/Crop_growth

## Low hunger and water-pit escape (2026-12-14 19:58 guide search)
Situation: daytime tod6767→8307, hp18 food3 saturation 0, no cooked food, 1 wheat/7 wheat seeds, stone tools complete, 13 dirt/11 planks/1 boat/1 door/1 furnace, just trapped in a water pit (all-directions-fluid), queue starterBase→collectFood→farmCycle→animalPen, 8/105 advancements (plant_seed unlocked).
Written into game-VM knowledge.json humanTechniques 33 categories/296 entries → 34/307 (new lowHungerWaterPit category, importedAt=2026-12-14-guide1958, backup knowledge.json.bak-guide-20261214-1958; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **food=3 is not near death**: <=6 can't sprint, <18 doesn't heal, >0 doesn't starve. Walking/sneaking adds no exhaustion; walking flat ground back to base barely drops hunger. Exhaustion conversion, 1 hunger per 4.0: swimming 400 blocks, jumping 80 times, mining 800 blocks, attacking/taking damage 40 times, sprinting 40 blocks — at low hunger avoid combat damage; pillaring out of water is cheap.
- **Two-stage resupply**: +4 to 7 restores sprinting first, then +15 to 18 for healing. Bread 5/6 only reaches 8; two cooked steaks 8/12.8 reach 19. Wheat/seeds are inedible; 3 wheat = 1 bread. With only 1 wheat, farmCycle takes priority only with >=2 mature plants in the field; otherwise collectFood before starterBase/animalPen.
- **Water-pit escape**: solid blocks replace water; fill dirt steps ahead of your feet to climb out block by block, keep planks. A boat on the water crosses with no hunger cost; pit too small: fill dirt first. Doors (Java) form an underwater breathing space but can't be climbed.
- **Bridge foods**: dried kelp 1/0.6, fastest at 0.8s, eat 4 to reach 7. Mushroom stew 6/7.2 (bowl + red/brown mushrooms), one bowl to 9. Sweet berries/glow berries 2/0.4; moving in a berry bush deals 1HP per 0.5s — pick from outside.
- **Afternoon order**: food3, no cooked food, shelter 58 blocks away, spawning in about 5 minutes: collectFood → return to shelter and seal in; starterBase/animalPen/explore deferred. No food found: enter shelter and wait for dawn; food stays at 3 without starving. No night sheep/ore hunts at low hunger.
Sources: https://minecraft.wiki/w/Tutorials/Hunger_Management , https://minecraft.wiki/w/Dried_Kelp , https://minecraft.wiki/w/Berry_bush , https://minecraft.wiki/w/Tutorials/Underwater_Home

## Exposed-ore approach geometry and stance (2026-12-14 20:58 guide search)
Situation: daytime tod6067, hp20 food17, stone tools complete, no cooked food/no bed/no torches/no iron, inventory 9 planks/7 sticks/1 furnace, mining coal (24,66,851) blocked by a stone (25,66,852) in line of sight with repeated clearing failures, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 34 categories/307 entries → 35/318 (new oreApproachGeometry category, importedAt=2026-12-14-guide2058, backup knowledge.json.bak-guide-20261214-2058; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Mining reach 4.5 blocks from the eyes**: best stance 2-3 blocks horizontal, ore between foot and head height. Mining upward against a cliff is easily blocked by protruding blocks; step back 1-2 blocks or sidestep to an angle first.
- **First line-of-sight hit is the target**: if the crosshair hits the blocking stone first, mining the ore must fail. Dig the blocking block out as an approach passage (1 wide 2 high, head-height then foot-height) or sidestep 1 block; 2 failures from the same stance force a stance change — no in-place retries.
- **High ore: pillar, don't jump-mine**: ore 2+ blocks above feet: pillar 1-2 dirt/cobblestone, mine, then dig down block by block. Floor ore: side-dig from an adjacent block. Ceiling ore: diagonal dig from the side. Never stand directly above/below.
- **Cliff catch platform**: place 1 block against the wall under the vein to catch drops; mine the lowest layer first. Drops falling off the cliff: record coordinates, don't jump to retrieve.
- **Coal doesn't wait for Fortune**: wooden pickaxes can mine it, 1 coal + 0-2 experience. Short on torches: mine 4 coal = 16 torches, make and place them first. Early follow-mining into walls only 2 blocks deep.
- **Failure changes target**: same coordinates failing 2-3 times → 90-second cooldown, switch to another exposed ore or chop logs for charcoal backup. Scaffolding (bamboo + string) is late-game; early pillaring uses dirt/cobblestone, keep 32.
Sources: https://minecraft.wiki/w/Mined , https://minecraft.fandom.com/wiki/Tutorials/Pillar_jumping , https://minecraft.wiki/w/Coal_Ore , https://blog.curseforge.com/how-to-make-scaffolding-in-minecraft/

## Wheat bone-meal bread and daytime creepers/slab paths (2026-12-14 21:58 guide search)
Situation: daytime tod6724, hp20 food10 saturation 0.8, stone tools complete, 2 wheat/4 wheat seeds/1 bone/2 arrows, 8 torches, 135 cobblestone, no cooked food/no reachable bed, creeper 19.4 blocks away, queue collectFood→farmCycle→animalPen→chestStore, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 35 categories/318 entries → 36/329 (new wheatBoneBreadCreeperPath category, importedAt=2026-12-14-guide2158, backup knowledge.json.bak-guide-20261214-2158; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Instant bread**: 2 wheat, 1 plant short; 1 bone = 3 bone meal. Each bone meal advances 2–5 stages (of 7), averaging about 2.4 to mature 1 plant; 3 usually suffice but the minimum 2+2+2=6 doesn't guarantee it. Apply one at a time to the highest-stage plant, stop the moment it matures; don't spread over seedlings.
- **Harvest/allocation**: harvest only stage-7 golden wheat (immature drops seeds only); mature gives 1 wheat + 1–4 seeds, replant immediately. 3 wheat to bread first, keep 4 for breeding; 9-wheat hay bales are just compressed storage.
- **Bread timing**: 5/6; at food10 one bread reaches 15, no healing. At full hp save it until food15 to reach exactly 20, or eat 2 in a row; hp<15 with food<18: eat immediately.
- **Composter loop**: wheat seeds 30%, about 21 per bone meal; compost only surplus beyond keeping 4. Wheat 65% but edible — don't compost it. Bones craft directly into 3 bone meal; don't compost bones.
- **Daytime creepers**: sunlight doesn't bother them; detect 16 blocks, 3-block 1.5s fuse. Beyond 19 blocks don't walk in; detour first. Lure away from farm/chest/bed to open ground before fighting; stone sword 4 hits/stone axe 3, step back >3 blocks after each hit. Gunpowder 0–2 is mid/late-game; no dedicated trips unarmored. Cats scare them off at 6 blocks; tame a door guard only with food surplus.
- **Cobblestone slab paths**: 3 cobblestone = 6 slabs; pave base–farm–chest routes 1 wide with bottom slabs: no jumping, bottom slabs don't spawn mobs (top/double slabs do). Dirt paths only mark, no speed. Torches beside the path. goto failing twice: segmented relays of 16–24 blocks.
Sources: https://minecraft.wiki/w/Bone_meal , https://minecraft.wiki/w/Crop_farm , https://minecraft.wiki/w/Composter?oldid=3856382 , https://minecraft.pl/en/wiki/mobs/creeper , https://minecraft.wiki/w/Tutorial:Spawn-proofing , https://minecraft.wiki/w/Slab

## Daytime underground escape and skeleton line of sight/door sealing (2026-12-14 22:58 guide search)
Situation: daytime tod2439 but underground enclosed localDark, hp20 food17, stone tools complete, 3 oak doors/19 dirt/11 cobblestone in offhand, no cooked food/no bed/no torches, skeleton 14.3 blocks below, exposed coal (29,60,897) and iron (30,59,886) below, queue collectFood→farmCycle→animalPen, 8/105 advancements, 50 deaths.
Written into game-VM knowledge.json humanTechniques 36 categories/329 entries → 37/340 (new enclosedEscapeSkeletonDoor category, importedAt=2026-12-14-guide2258, backup knowledge.json.bak-guide-20261214-2258; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Daytime underground dark ≠ night**: daytime tod with skyLight=0 doesn't wait for dawn and doesn't schedule collectFood spinning; escape jumps the queue, food tasks happen on the surface.
- **Diagonal staircase up**: 1 wide 2 high, 1 forward 1 up, dig head-height first, never dig straight overhead (gravel suffocation/water-lava flooding). Gravel columns: step back and let them fall; if buried, dig sideways. Blue water drips/red lava drips: stop digging, sidestep. Head toward base/logs, not hostile/water sounds.
- **Skeleton line of sight**: detect 16 blocks, shoot with line of sight at 15; a wall breaking line of sight is safety. Bow draw 1s + wait 2s (1s on hard), interval about 3/2s, arrows 1–5 damage. No shield: no straight charges — strafe diagonally or change cover. Within 4 blocks they back away shooting; stone sword 4 hits. Daytime helmetless skeletons hide in shade; don't chase them to the surface. Escape = disengaged; don't descend for bones.
- **Coal/iron below: record coordinates first**: no torches/no cooked food: don't go down. Restock food and torches on the surface, then return for a short dig; first iron to shield.
- **Oak doors**: placed on a solid top face, 2 blocks tall; zombies/skeletons can't open them, villagers can. Hard-mode zombies break wooden doors — block inside with cobblestone at night. Doors at frequently used mine entrances; solid-seal 2 blocks for long-term storage (door blocks can still spawn mobs); pressure plates inside only. Peek out at exits scanning for creepers/shade mobs; mark seals and record coordinates.
Sources: https://guide.astroworldmc.com/how-to-fight-skeletons , https://minecraft.wiki/w/Tutorials/Exploring_caves , https://minecraft.fandom.com/wiki/Door , https://minespecs.com/blog/common-beginner-mistakes/

## Zombie detection/reinforcements and coal-iron batches (2026-12-14 23:58 guide search)
Situation: daytime tod6319, underground dark at Y58, hp20 food20 saturation 5, 2 coal/5 sticks/1 plank/1 log, no torches/no cooked food/no bed, coal ore 1-2 blocks away, iron ore about 10 blocks, zombie 22.3 blocks below at Y45, queue mineStone→collectFood, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 37 categories/340 entries → 38/351 (new zombieCaveIronBatch category, importedAt=2026-12-14-guide2358, backup knowledge.json.bak-guide-20261214-2358; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Zombie detection 35 blocks** (with line of sight; groans only 16): at 22 blocks it may already be locked on. Break line of sight / seal 2 blocks high to break the lock.
- **Two reinforcement layers**: all difficulties call kin when hurt; hard adds 0-10% new zombie spawns (7-40 blocks away). In caves, seal side passages before fighting.
- **Hits**: 20HP + 2 armor; stone sword about 5 hits/stone axe 3. Baby zombies 5%, 1.5x speed, fit 1-block gaps — seal the full 2 blocks.
- **2-coal allocation**: 1 coal + 1 stick in 2x2 crafts 4 torches for immediate light; the other coal stays fuel for 8 items. Furnace first at 8 cobblestone; raw iron in batches of 4 (shield 1 + iron pickaxe 3).
- **The shield gap is planks**: a shield needs 6 planks; 1 plank + 1 log on hand = 5, 1 short — chop 1 log before iron mining. Keep 2 sticks: iron pickaxe 1, torch 1.
- **Retreat point**: raw iron 4 / torches <4 / zombie <15 blocks: retreat and smelt. At full food underground, short batches only, no deep exploration.
Sources: https://guide.astroworldmc.com/how-to-beat-a-zombie , https://chunkscan.com/zombies , https://minecraft.wiki/w/Tutorial:Mining , https://minecraft.wiki/w/Coal , https://minecraft.wiki/w/Torch

## Surplus material allocation and stopping gathering (2026-12-15 00:58 guide search)
Situation: daytime tod6160, hp17 food8, wooden pickaxe only, 13 oak planks + 4 birch planks + 14 sticks + 43 dirt + 2 birch saplings, no cooked food/no torches, coal (5,65,849) and iron (15,62,853) nearby with crafting table and furnace, queue mineStone→craftChain→collectFood, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 38 categories/351 entries → 39/362 (new surplusInventoryBudget category, importedAt=2026-12-15-guide0058, backup knowledge.json.bak-guide-20261215-0058; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Stop-gathering threshold**: at planks ≥12 + sticks ≥10 with only a wooden pickaxe, the bottleneck is cobblestone. Stop chopping/converting planks/making sticks; spend time on the cobblestone/coal/food gaps.
- **17-plank allocation**: lock shield 6 (mixed species OK) + bed 3 = 9 untouchable; remaining 8 choose one: boat 5 same species or doors 6 same species = 3 doors. Chest on hand: no new chest. Birch 4 goes into the mixed-species shield first; keep the oak same-species batch whole for boat/doors.
- **14-stick allocation**: stone tools 5 + torches 4 + iron pickaxe reserve 2 + spare 3. Sticks as fuel smelt only 0.5 items, the worst; keep surplus for ladders/fences, never burn.
- **Cobblestone target 8**: stone pickaxe 3 + stone axe 3 + stone sword 2. Furnace nearby: no second furnace, saving 8 cobblestone. Wooden pickaxe mines only the first 3, then stone pickaxe; retired wooden pickaxe is a spare / fuel for 1 item.
- **Workstation reuse**: crafting table/furnace/chest within 16 blocks: use directly, don't make new ones. Record scattered workstation coordinates as wilderness supply points; don't dismantle them.
- **43 dirt**: keep 32 for pillaring/sealing/bridging, excess 11 to chest. Dirt has no gravity, the best scaffolding, but no long-term dirt walls (explosion-prone).
- **2 birch saplings**: don't burn (0.5 items) or compost (30%); plant by the base, light ≥9, spacing 4-5 blocks, replant after chopping.
- **Order/timebox**: tod6160 is about 5.8 minutes from spawning: mine stone 2 min → mine coal, torches 1 min → hunt and cook 2 min → 1 min reserved to return to shelter. At food8, stone tools before hunting; record iron coordinates and mine once food and torches are ready.
Sources: http://minespecs.com/blog/essential-crafting-recipes/ , https://minecraft.wiki/w/Stick , https://minecraft.wiki/w/Shield#Ominous , https://minecraft.1337wiki.com/dirt/ , https://www.minecraft.net/en-us/article/taking-inventory--sapling

## Tree-chopping geometry and same-species batching (2026-12-15 01:58 guide search)
Situation: daytime tod about 6125, hp20 food20, respawned empty-inventory, gatherWood goto repeatedly failing (target log at y76, bot at y70), craftChain stuck on mixed planks under 4 of one species, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 39 categories/362 entries → 40/373 (new treeChopGeometry category, importedAt=2026-12-15-guide0158, backup knowledge.json.bak-guide-20261215-0158; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **goto target: ground beside the trunk**: never a log block at y+4 or higher (pathfinder canopy climbing always fails). Stand 1 block from the trunk, chop the foot-to-head section.
- **Chop from the lowest block up**: birch is 5–7 blocks tall with leafless bottom 2–3 rows — chop those first, then stand on the stump/pillar dirt up block by block. Clear only 1–2 leaves blocking line of sight.
- **Same-species batching**: crafting table 4 / boat 5 / doors 6 planks must be one species. Empty inventory: lock one tree species and chop 4–6 logs in a row before crafting. 1 log = 4 planks; one birch gives 20–28 planks, enough for crafting table + wooden pickaxe + shield reserve. One full tree, then stop and enter the stone age.
- **Leaf decay: don't hand-clear**: leaves >6 blocks from logs decay automatically with hand-mining drop rates (saplings 5%, sticks 2%, oak apples 0.5%). Miss one log and leaves within 6 blocks never decay — chop the whole tree. One birch has 50–60 leaves, expecting 2–3 saplings.
- **Pillaring/fallen logs/safety**: top section: pillar dirt, chopping as you pillar; no jump-chopping, no standing on leaves. Horizontal fallen logs 5–8 blocks need zero clearing — prioritize them. Chop with open ground behind you, scanning for hostiles; no chopping at dusk.
- **Tool rhythm/switching trees**: bare hand 3s / wooden axe 1.5 / stone axe 0.75s. Upgrade before batching; never chop with a pickaxe. Same tree goto failing twice: switch to a flat-ground tree, no retries.
Sources: https://minecraft.fandom.com/wiki/Birch_tree , https://minecraft.fandom.com/wiki/Leaves , https://minecraft.1337wiki.com/saplings/

## Held torches don't emit light / copper uses / chest anchors (2026-12-15 02:58 guide search)
Situation: daytime tod8531 but underground localDark blockLight=0, hp20 food11, stone tools complete, 35 torches in offhand, 2 coal, 60 cobblestone, 18 raw copper, no cooked food/no bed, zombie 13.2 blocks below, iron ore nearby, chestStore repeatedly failing on a dead anchor, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 40 categories/373 entries → 41/384 (new copperTorchChestAnchor category, importedAt=2026-12-15-guide0258, backup knowledge.json.bak-guide-20261215-0258; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Vanilla held torches don't emit light**: Java vanilla has no dynamic lighting; main/offhand or dropped torches produce no block light — placed torches emit 14. 35 in the offhand with blockLight=0 is the evidence; their value is only being ready to place. In darkness place as you go, 1 every 10–12 blocks, verify blockLight>0 after placing, wall-mount to keep paths clear.
- **Copper is not an iron substitute**: in 1.21.4 copper makes no tools/weapons/armor (copper tools are 1.21.9+ — don't apply newer guides), no shield/iron pickaxe/bucket. 18 raw copper: smelt in passing and chest it; 9 ingots = 1 copper block, exactly 2 blocks. Keep off the hotbar, no dedicated smelting trips. Early uses only: lightning rod 3 ingots, copper doors 6 ingots = 3 doors, spyglass 2 ingots + amethyst (late game).
- **Chest opening**: a solid opaque block above blocks opening; bottom slabs/stairs/glass/ice/another chest allow it in Java. Double chests at the same Y and facing merge into 54 slots; sneak-place to keep single chests.
- **Verify anchors first**: chestStore arriving to no chest = dead anchor. Check the coordinate block first, scan for existing nearby chests and update the anchor; none found: make a new chest by the shelter. 2 failures: switch anchors; never repeat goto to dead coordinates. When storing, keep stone tools/16 torches/food/32 sealing blocks; surplus cobblestone/raw copper/building materials go to chest.
- **Underground order**: at food11 hp20, place torches and confirm the zombie retreat route first; short-dig exposed iron in line of sight to a batch of 4, or return to the surface to hunt — choose one, about a 2-minute timebox.
Sources: https://stealthygaming.com/turn-on-dynamic-lighting-minecraft/ , https://beebom.com/minecraft-copper/ , https://minecraft.wiki/w/Chest#Large_Chest

## 2x2 inventory crafting and carrying a crafting table (2026-12-15 03:58 guide search)
Situation: daytime tod about 8400, hp20 food20, stone axe and pickaxe, 2 coal/6 sticks/8 torches/17 cobblestone, no cooked food/no bed, coal and iron nearby with scattered crafting tables and furnaces, craftChain repeatedly failing goto to a crafting table, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 41 categories/384 entries → 42/395 (new inventoryCraftingTable category, importedAt=2026-12-15-guide0358, backup knowledge.json.bak-guide-20261215-0358; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Sort by size first**: the 2x2 inventory grid crafts anywhere: logs→planks, sticks, torches, the crafting table itself. Stone sword/stone pickaxe/furnace/chest/bed/boat/doors/shield/bread have width or height 3 and need the 3x3 table. On craftChain failure, check recipe size first; don't goto a table for every craft.
- **Immediate payoff**: 2 coal + 6 sticks on the spot = 2 torch batches +8 = 16, hitting the threshold, 4 sticks left, no waiting for a table.
- **Crafting tables are portable**: 4 planks (mixed species OK) to craft, axe-break to retrieve, always drops. goto failing twice: make a new one on the spot (1 log = 1 table), leave the old as a supply point. Furnace retrieval needs a pickaxe; empty the furnace first.
- **Other 2x2**: shears 2 iron diagonal, flint and steel iron + flint, bowls 3 planks = 4, levers, buttons, tool merging. Mixed species OK: crafting table/sticks/bed/shield. Same species required: boat/doors/chest/slabs.
Sources: https://minecraft.wiki/w/Crafting , https://minecraft.wiki/w/Tutorials/Your_first_10_minutes , https://minecraft.fandom.com/wiki/2%C3%972_grid

## Healing-cost accounting and soft landings (2026-12-15 04:58 guide search)
Situation: daytime tod about 7800, hp2.3 (just dropped about 17.7 in one hit from 20) food15 saturation 0, no food/no bed, stone tools complete, 14 torches, 2 coal, collectFood repeatedly failing, chestStore running 377 seconds at low health, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 42 categories/395 entries → 43/406 (new regenMathSoftLanding category, importedAt=2026-12-15-guide0458, backup knowledge.json.bak-guide-20261215-0458; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Healing cost**: each 1HP healed costs 6 exhaustion = on average 1.5 points of saturation+hunger. One food's healing ≈ (hunger-17+saturation)/1.5. At food15, cooked steak heals about 10HP, bread/cooked cod about 6HP, apples about 2-3HP.
- **Raw-food trap**: raw chicken/raw cod/raw mutton at 2 points from food15 only reach 17, never triggering healing. Raw beef/raw pork at 3 points just reach 18 for 1-2HP. Cook raw meat first; rotten flesh nets about 1HP as a last resort; spider eyes never at low health; golden apples/honey bottles are edible at full hunger as first aid.
- **Long-task interruption**: hp<8 interrupts organizing/storing/farming. eat with no food is a dead queue — switch to huntFood/cookFood immediately. Resume the main line only at hp>=15 or food>=18 while healing.
- **No animals: change area**: passive cap 10, one attempt per 400 ticks, grass blocks light >=9, 24-128 blocks, never despawn so the cap stays full. 2 repeated failures near base: walk straight to new grassland chunks; don't wait in place.
- **Pre-laid soft landings**: water/cobweb/powder snow/slime/sweet berry bush/scaffolding-sneak negate damage, hay bales/honey blocks x0.2, beds halve fall distance, ladders/vines reset it. Don't rely on MLG; pre-lay farm/base landing spots, sneak and fence cliff edges. At hp2.3, hard ground max fall 5 blocks, hay bale 17, bed 11. Dripstone fall distance +2.5 with doubled damage — avoid. Falling into a sweet berry bush stops movement; clear the bush first, moving inside deals 1HP per 0.5s.
Sources: https://minecraft.wiki/w/Tutorials/Hunger_Management , https://minecraft.wiki/w/Food#Starvation , https://minecraft.wiki/w/Water_Bucket_Clutch , https://guide.astroworldmc.com/how-mob-spawning-works-minecraft

## Daytime zombie burning and low-health disengagement (2026-12-15 05:58 guide search)
Situation: daytime tod about 6535, hp2.3 food10, zombie approaching at about 10.7 blocks, bed about 3 blocks away, no food, stone tools complete, 14 torches, 2 coal, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 43 categories/406 entries → 44/417 (new zombieDaylightEscape category, importedAt=2026-12-15-guide0558, backup knowledge.json.bak-guide-20261215-0558; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Three daytime no-burn checks**: helmet (burns only after sunlight wears it out)/shade/water; rain and powder snow extinguish; husks never burn. Never assume daytime zombies self-ignite: lure into open sunlight and open 8+ blocks; burning zombies still attack.
- **Speed**: walking 4.317 / sprinting 5.612 / sprint-jumping 7.127 blocks/s. Adult zombies are about walking speed — flat-ground sprinting shakes them; baby zombies are faster, needing pillaring/door sealing. Sprint only at food>6; at 16 blocks opened, switch to walking and keep the reserve.
- **Pillar 2 blocks** against adult zombie melee (not skeletons/creepers/spiders), dig down block by block. **Door raised 1 block**: zombies can't reach or break it; fence gates likewise.
- **Picked-up gear makes them permanent**: zombies picking up swords/armor/tools never despawn and may hit you with the weapon. Check what it's holding before recovery; don't drop valuables while fleeing.
- **Despawn rings**: >128 blocks instant despawn, 32–128 blocks after 30 seconds at 1/800 per tick, within 32 blocks never despawns. A zombie by the base that you outrun is mostly gone when you return.
- **Drop accounting**: rare drops total 2.5%, one of three (iron/carrot/potato about 0.83% each, requires a player kill; burning to death drops only 0–2 rotten flesh). Don't farm zombies for seed stock. Head submerged in water 30+15 seconds turns them into drowned; luring into water is not disengaging.
Sources: https://www.minepedia.app/mobs/zombie/ , https://minecraft.wiki/w/Zombie#Leader , https://www.mc-mod.net/the-real-reason-certain-mobs-despawn-unexpectedly/ , https://minecraft.wiki/w/Step

## Cliff iron/coal batches and first-iron accounting (2026-12-15 06:58 guide search)
Situation: daytime tod about 6685, hp20 food20, stone tools complete, 1 cooked porkchop, 8 torches in offhand, 1 plank, 0 sticks, 21 cobblestone, 3 iron ore and 3 coal ore nearby on the same Y64 cliff face, no bed/no iron, queue collectFood→farmCycle→animalPen→gatherWood, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 44 categories/417 entries → 45/428 (new cliffIronCoalBatch category, importedAt=2026-12-15-guide0658, backup knowledge.json.bak-guide-20261215-0658; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Y64 iron is only a small vein**: main batch Y-24–56 peaking at 16, mountain batch Y80+, small batch Y-64–72 uniform (veins 0–5 ores). 3 ores at Y64 are most of the vein; follow-mine 1–2 blocks into the wall then stop. Don't open tunnels to complete an iron pickaxe; production iron goes to Y16.
- **Coal follow-mining value is the opposite**: coal veins reach 37 ores and 50% of exposed coal is removed, so more may hide behind walls. On the same cliff, mine coal first to about 4 total (fuel + torches + spare), then iron; both with a stone pickaxe, verifying inventory delta.
- **Plank/stick gap**: 1 plank, 0 sticks: chop 2 logs = 8 planks, 9 total: shield 6, 2 planks make 4 sticks (iron pickaxe 2 + spare 2), 1 left. Chop while smelting runs in the background.
- **Raw iron allocation**: ≥4 shield + iron pickaxe; =3 shield first, keep 2 waiting for the 4th ore (same-color sheep and no bed: shears instead); ≤2 shield only. Don't wait to batch: 1 coal starts smelting 3–4 raw iron immediately; an early shield beats fuel savings.
- **Cliff recovery/offhand/timebox**: catch platform under ore, scan the cliff base when leaving. Shield made: offhand torches swap to shield. Batch cap 2 minutes; tod≥10500 or hostile <16 blocks: stop follow-mining, return to shelter.
Sources: https://theseedmap.com/find/iron/ , https://minecraft.fandom.com/wiki/Iron_ore , https://theminecraftwiki.com/wiki/coal-ore/ , https://www.howtocraft.net/minecraft/shield

## Pillar-top descent and junk-stone building materials/dusk return (2026-12-15 07:58 guide search)
Situation: daytime tod about 8440 (about 178 seconds to sunset), hp20 food20, on a y77 pillar top, zombie 17 blocks below, no cooked food/no bed, 2 planks, 9 granite + 12 andesite, 6 saplings, explore repeatedly failing, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 45 categories/428 entries → 46/439 (new pillarDescentJunkStone category, importedAt=2026-12-15-guide0758, backup knowledge.json.bak-guide-20261215-0758; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Descend from the pillar top before exploring**: goto to distant ground fake-succeeds. Dig down block by block or drop ≤3 blocks; schedule ground tasks only after landing. tod≥8000: stop new exploration, return to shelter.
- **Descend sideways, back to the zombie**: detection 35 blocks, shade doesn't burn. On landing head straight back to shelter; don't turn and fight. Bats = dark-cave indicator, harmless.
- **Junk-stone building materials**: granite/andesite are decorative only; spend them first on pillaring/sealing, keep cobblestone. Stonecutters in Java need 1 iron + 3 stone, and variants can't substitute in recipes; make one after iron armor or take a village's.
- **Late-game scaffolding**: 6 bamboo + 1 string = 6; jump up, sneak down, 6 blocks horizontal, break the base to recover the whole column; sneaking on top passes through downward. String goes to the bow first; untested for the bot, not adopted.
- **Plant saplings by the shelter**, don't carry them all. Full hunger sealed in at night, standing still, burns no hunger. At dawn: mine coal near shelter first → restock planks → hunt → cliff-below iron for the shield.
Sources: https://guide.astroworldmc.com/how-to-make-scaffolding , https://minecraft.fandom.com/wiki/Granite , https://minecraft.fandom.com/wiki/Andesite , https://guide.astroworldmc.com/how-to-defend-your-base-from-mobs

## Pillager patrol avoidance and ominous bottles (2026-12-15 08:58 guide search)
Situation: daytime tod6941 but underground enclosed localDark, hp11.7 food16, no cooked food/no shield/no armor/no torches, 2 bones, 2 arrows, skeleton 5.6 blocks away, 3 pillagers 13–15 blocks away on the surface, queue collectFood→farmCycle→animalPen→gatherWood, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 46 categories/439 entries → 47/450 (new pillagerPatrolAvoid category, importedAt=2026-12-15-guide0858, backup knowledge.json.bak-guide-20261215-0858; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Daytime threat**: after 5.5 game days, every 10–11 minutes a 20% chance spawns 1–5 (1 captain with an ominous banner) 24–48 blocks away, needing only block light ≤8, ignoring sky light, never burning in sunlight; waiting for dawn doesn't remove them. Block light ≥9 around the shelter prevents spawn points but not patrols walking in.
- **10-block provocation line**: normally they follow the captain wandering, only staring; approaching within 10 blocks or attacking first makes them load crossbows and pursue (pursuit reaches 64 blocks). At 13–15+ blocks don't walk toward them; seal the door and wait for them to wander off, or pick the exit facing away; breaking line of sight disengages.
- **Firepower accounting**: 24HP, 1 arrow per 3 seconds, range about 8 blocks, detection 32 blocks, arrow damage Normal 3–5/Hard 5–7HP. 3 pillagers one volley: 9–21HP. At hp11.7 unarmored shieldless, one or two volleys kill. Stone sword 5 hits/stone axe 3 kills 1. Hitting one alerts the whole patrol; friendly fire doesn't start infighting. Shields fully block crossbow arrows; fight them one by one from behind cover only with shield + hp≥15.
- **Captain drops a bottle, no curse (1.21.4)**: always drops an ominous banner + ominous bottle (I–V random), no direct Bad Omen. Chest the bottle, don't drink it: drinking gives 100 minutes of Bad Omen, entering a village starts a raid 30 seconds later. Drink only for a dedicated raid run for Hero of the Village discounts once iron armor/enchanting are complete.
- **Drop timing**: arrows 0–2, crossbow 8.5% (a stringless ranged source, expecting about 1 per 12 pillagers); shieldless at low health, don't fight for drops. Java patrol pillagers drop no emeralds. Patrols also attack villagers/wandering traders; don't lure them toward villages/farms while fleeing.
- **Despawn/waiting**: >128 blocks instant despawn, 32–128 random, within 32 never despawns. Blocked at a door: seal it and wait for wandering, or exit facing away, walk far, then return. A crossbow breaks after 465 shots turning its pillager passive — impractical. They shoot crossbows in water too; jumping in water doesn't dodge bolts.
- **Current order**: don't open the door toward the patrol → wait for them to leave or exit facing away → forage to food18 and heal → mine coal, torches, light the surroundings → fight patrols only after iron shield. A collectFood goto toward the patrol crosses the 10-block provocation line; scheduling checks pillager distance/bearing first.
Sources: https://minecraft.wiki/w/Patrol , https://minecraft.fandom.com/wiki/Pillager , https://minecraft.fandom.com/wiki/Patrol

## Cobblestone batch accounting and creeper blast cover (2026-12-15 09:58 guide search)
Situation: daytime tod6948 but underground dark, hp20 food20, wooden pickaxe only, 9 planks (4 oak + 5 birch) + 2 oak logs + 7 sticks + 1 dirt, no cooked food/no torches/no bed, 2 creepers 20–23 blocks below, coal and iron nearby, queue mineStone target 11→craftChain→collectFood, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 47 categories/450 entries → 48/461 (new cobbleBatchCreeperCover category, importedAt=2026-12-15-guide0958, backup knowledge.json.bak-guide-20261215-0958; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Mine 3 first to upgrade**: wooden pickaxe durability 59, speed 2x (stone 1.15s/cobblestone 1.5s); stone pickaxe durability 131, speed 4x (stone 0.6/cobblestone 0.75/coal and iron 1.15s). mineStone target 11: mine 3 for the stone pickaxe, remaining 8 with stone.
- **11-cobblestone accounting**: stone pickaxe 3 + stone axe 3 + stone sword 2 = 8, 3 spare kept. No furnace in inventory/nearby: total target 16 (+furnace 8). Confirm the furnace before stopping. Cobblestone/cobbled deepslate/blackstone mix freely for stone tools and furnaces.
- **7 sticks/9 planks**: sticks: tools 5 + 2 left (torches before iron-pickaxe reserve). Planks lock shield 6 + bed 3; 2 oak logs kept for charcoal/stick restock.
- **Creepers beyond 20 blocks are unlocked**: detection 16 blocks needs line of sight; mining noise doesn't attract them. Don't descend toward them; <16 blocks stop mining and retreat; never wait for the 3-block 1.5s fuse.
- **Blast accounting/cover**: power 3, damage radius about 6 blocks, Normal point-blank max about 43HP — death at full health. Open 7 blocks or break line of sight to cancel the fuse; fleeing, don't run toward cliff edges (knockback falls). Blast resistance cobblestone 6 > planks 3 > dirt 0.5: seal caves/staircases with cobblestone, shelter lower walls cobblestone, bed/chest off outer walls.
- **Two creepers/stance**: shieldless unarmored don't fight (stone sword 4 hits); the first explosion's knockback and terrain destruction push you toward the second. Cliff-face mining: don't stand on thin suspended layers; side-dig floor ore. Coal torches and lighting before iron.
- **Axe/sword split/experience**: stone axe 9 damage for hunting/chopping before stone sword 5 damage with sweep. Coal mining 0–2 experience collected in passing; death experience drop cap 100 points.
Sources: https://zolth.com/minecraft/creeper/ , https://www.minecraftmaps.com/tools/explosion-calculator , https://minecraft.pl/en/wiki/items/pickaxe , https://minecraft.wiki/w/Cobbled_Deepslate?mobileaction=toggle_view_mobile

## No bed: build the shell first, and wolf bodyguards (2026-12-15 10:58 guide search)
Situation: daytime tod about 7238, hp12.3 food11, stone tools complete, 40 cobblestone/12 dirt/5 birch planks/10 sticks/4 torches, no cooked food/no bed/no iron, just escaped an enclosed water pit, starterBase stuck for no sheep, collectFood 0/8, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 48 categories/461 entries → 49/472 (new shelterShellWolfGuard category, importedAt=2026-12-15-guide1058, backup knowledge.json.bak-guide-20261215-1058; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Decouple shell and bed**: the bed solves respawn/skipping night, the shell solves night safety. No sheep: build the shell first; sheep-finding is not a house-building prerequisite.
- **Minimal shell accounting**: 5x5 outer / 3x3 interior / walls 2 high (30 blocks) + bottom-slab roof (15 cobblestone = 30 slabs) ≈ 45 block-equivalents, replacing the 3-high walls' 71 blocks. Bottom-slab roofs don't spawn mobs; a sealed roof stops spiders/endermen.
- **Material allocation**: lower layer cobblestone for blast resistance, upper layer dirt, roof slabs 15 cobblestone keeping 7 spare. 5 planks = fence gate 2 + bed reserve 3.
- **Fence-gate entrance**: 4 sticks + 2 same-species planks, collision 1.5 blocks; zombies can't open or break it (beats wooden doors), villagers can open it. Offset wall inside the door against skeleton shots; pressure plates inside only.
- **Segmented construction**: lower walls + gate → upper walls → roof → torches/furniture; segments are interruptible and recorded. Unroofed at night: seal in inside the shell. No-bed nights: smelt/mine inside the shell; phantoms can't enter under a roof.
- **Wolf bodyguard**: bones tame at 1/3 each — carry 6-10. Don't hit wild wolves (the whole pack turns hostile). Tamed: 40HP, bites 4, chases skeletons, won't attack creepers. Rotten flesh heals wolves with no poisoning. Sit-guard the base; don't bring wolves mining. Food unstable: bones go to wheat bone meal first.
Sources: http://minecraftuz.mezes.uz/guides/mob-proof-base , https://www.crazyarcade.online/guides/minecraft-first-safe-base , http://guides.9minecraft.net/basics/how-to-build-gate/ , https://minecraft.pl/en/guides/how-to-tame-animals , https://gamertagmythras.com/blog/minecraft/minecraft-taming-breeding-guide

## Dark areas: coal torches first, and cobblestone target audit (2026-12-15 11:58 guide search)
Situation: daytime tod about 8046 but underground localDark blockLight=0, hp20 food20, stone axe and pickaxe, no sword, 17 dirt/13 sticks/1 log/2 planks/3 saplings/1 furnace, no torches/no cooked food/no bed, queue mineStone target 14, coal ore (28,59-60,896) nearby, iron ore deep at Y46, shelter 33 blocks away, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 49 categories/472 entries → 50/483 (new darkCoalTorchFirst category, importedAt=2026-12-15-guide1158, backup knowledge.json.bak-guide-20261215-1158; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Dark-area wrong order**: light 0 spawns mobs even in daytime; a mineStone batch scheduled before coal-mining/torch-making is misordered. Light source first, then bulk work.
- **Mine coal first**: coal veins 0-37 ores, 50% of exposed lower-layer coal removed; 3 exposed ores: follow-mine behind the wall. Gather 4 coal = 16 torches, craftable in the 2x2 inventory grid; 13 sticks are plenty.
- **Cobblestone target audit**: stone sword 2 cobblestone, furnace exists — don't remake it (saves 8), stone shovel 1 optional. Target 2-5, not 14. craftChain checks existing finished goods first.
- **Grass blocks line of sight**: clear grass_block first (shovel fastest; pickaxe/axe get no speed bonus), then mine stone. No retrying the same target.
- **Furnace emergency light**: smelting emits light 13. Place the furnace and burn logs → charcoal, lighting while producing torch material. Retrieve with a pickaxe when leaving.
- **Glow berry backup**: lush-cave vines bear berries emitting light 14; right-click picks berries for 2 hunger, picked vines go dark, bone meal regrows berries, azalea trees mark the cave. No dedicated trips.
- **Sugarcane paper chain**: harvest waterside cane in passing, plant directly beside water, harvest top 2 keep the base; Java bone meal doesn't work on it. 3 cane = 3 paper → books/maps/cartography table, after torches and food.
Sources: https://Minecraft.wiki/w/Coal_Ore?oldid=3778954 , https://minecraft.wiki/w/Smelter , https://Minecraft.wiki/w/Glow_Berries?oldid=3776754 , https://minescoop.com/guides/crafting/how-to-make-paper/ , http://minespecs.com/blog/essential-crafting-recipes/

## Canopy/slope exploration and seed expected value (2026-12-15 12:58 guide search)
Situation: daytime tod about 6546, hp20 food20, stone sword and pickaxe, 5 dirt/7 sticks/7 planks/1 log, no cooked food/no torches/no bed, 0 seeds, farm 121 blocks away, no sheep within 48 blocks, exploration goto repeatedly failing trapped in the canopy, misjudged as enclosed after landing and digging dirt, 8/105 advancements.
Written into game-VM knowledge.json humanTechniques 50 categories/483 entries → 51/494 (new canopySlopeSeedRoute category, importedAt=2026-12-15-guide1258, backup knowledge.json.bak-guide-20261215-1258; no restart for knowledge updates, seed syncs next restart) + planner-loop.md count sync.
- **Surface misjudged as enclosed**: skyLight=15 and landed, yet escapeIfEnclosed triggered dirt digging — a misjudgment. Leaf shade overhead ≠ enclosed; skyLight>0: just walk. Escape digging only for skyLight=0 with solid blocks on all sides.
- **Jump height 1.2522 blocks** climbs only 1-block rises; 2-block steep rises/1.5-block fences are unjumpable. Routes step ≤1 block; >1: detour via slopes or pillar dirt. Sprint-jump flat distance about 5 blocks max; the bot conservatively crosses ≤3. Exploration without cooked-food reserves walks.
- **Canopy is not a route**: leaves are solid and standable, but canopy goto to the ground always fake-succeeds. Descend along the trunk block by block, drop ≤3; schedule tasks only after landing. Slope waypoints: height diff ≤4, distance 16–24 blocks; steep in all directions means a ridge — traverse along contours.
- **Seed expected value**: short grass/tall grass/ferns each drop 1 wheat seed at 12.5%; expect 8 plants per seed, 32 plants for 4 seeds. Shears on grass drop no seeds, placing blocks to crush grass drops none, bone-mealing into tall grass still rolls only once with no yield gain. Sweep in passing, no dedicated trips; mature wheat returns 2.57 seeds on average, self-sustaining.
- **Merge routes**: farm 121 blocks away with 0 cooked food: no empty return trips. Sheep-finding/foraging/seeds pick one unexplored grassland direction and push straight, sweeping everything along the way — never three tasks each picking a direction and failing in rotation. 7 planks + 1 log = 11 planks, exactly shield 6 + bed 3 + 2 left; no iron and no wool: don't craft early, keep flexibility.
Sources: https://minecraft.wiki/w/Wheat_Seeds , https://Minecraft.wiki/w/Jump , https://minecraft.wiki/w/Double_tallgrass
