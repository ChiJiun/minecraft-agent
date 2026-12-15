# Skill reference (for the planner, KradleBench-style block list 43+27)

Skills are building blocks, not strategy: the planner assembles task chains (plan-queue.json, ≤6) and the bot executes them.
Safety gates: allowlist of 43, parameter clamping (n), 2-hour freshness, circuit breaker after 2 consecutive failures, and at night only sleep/cookFood/eat/organizeInventory/placeTorch/unstuck/returnBase/nightShelter/sealShelter/equipArmor/discardJunk/chestStore/craftTorches/collectDrops/scanSurroundings/escapeWater/returnBed are allowed.
state.json every 3 seconds includes the blocks43 list and the 27 world query results; approved skills can call query functions via ctx.world.

## Skills 43
| Task id | requires | provides |
|---|---|---|
| gatherWood | Trees nearby | Logs |
| craftChain | Logs/planks/cobblestone | Tools and crafting table |
| mineStone | Wooden pickaxe or better | Cobblestone |
| huntFood | Animals nearby | Food |
| getWoolBed | Sheep, or 3 wool + 3 planks | Bed and respawn point |
| cookFood | Furnace + raw meat + fuel | Cooked food |
| mineIron | Stone pickaxe + exposed iron ore | Raw iron |
| smeltIron | Furnace + raw iron + fuel | Iron ingots |
| craftIronGear | Iron ingots + sticks/planks | Iron pickaxe/iron sword/shield |
| escapeEnclosed | Daytime | Leave enclosed space |
| nightShelter | Blocks or natural cover | Safe night |
| explore | Daytime | New terrain information |
| staircaseMine | Stone pickaxe + food + torches | Underground iron ore/coal |
| farmStart | Seeds + hoe + dirt near water | Wheat farm |
| animalPen | 12+ fences | Animal pen |
| treehouse | 40+ planks | Treehouse platform main structure |
| organizeInventory | Items in inventory | Armor worn + hotbar layout + stack organizing + chest access |
| farmCycle | Farm + mature crops | Harvest + replant + food |
| breedAnimals | 2 animals of one species + feed | Bred babies |
| tradeVillager | Villager + emeralds or trade goods | Villager trade goods |
| enchantGear | Enchanting table + lapis + experience levels | Enchanted gear |
| mineCoal | Stone pickaxe + exposed coal ore | Coal fuel/torches |
| placeTorch | Torches, or coal + sticks | Lighting |
| collectSeeds | Grass | Wheat seeds |
| buildNetherPortal | 10 obsidian + flint and steel | Nether portal frame |
| unstuck | Trapped/underground | Escape back to the surface |
| returnBase | Base/bed coordinates in memory | Back at base |
| pillarUp | Pillaring blocks | Pillar up to escape/look out |
| bridgeSneak | Blocks + safe health | Sneak-bridge forward |
| scanVillage | Near a village | Villager/workstation/bed coordinates in memory |
| farmAutomation | Farm | Harvest after lighting/fence check |
| dragonFight | Bow + 32 arrows + slow falling + hp18 | Ender Dragon fight (refused below thresholds) |
| eat | Food in inventory | Hunger restored |
| sleep | Reachable bed + night | Skip night + respawn point |
| collectDrops | Drops nearby | Drops picked into inventory |
| equipArmor | Armor/shield in inventory | Best armor worn + shield in offhand |
| discardJunk | Excess junk in inventory | Inventory space freed |
| chestStore | Reachable base chest | Store valuables / retrieve spares |
| escapeWater | In water | Swim to surface / ashore |
| scanSurroundings | None | Surrounding entity/block scan in memory |
| returnBed | Bed coordinates in memory | Back beside the bed |
| sealShelter | Pillaring blocks | Sealed shelter |
| craftTorches | Coal/charcoal + sticks | Torch resupply |
| (approved skills) | See skills-approved metadata | See provides |

## World queries 27 (state.world)
- `getPosition`
- `getHealth`
- `getFood`
- `getHeldItem`
- `getInventory`
- `getEquipment`
- `getHotbar`
- `getFreeSlots`
- `getTime`
- `getWeather`
- `getBiome`
- `getDimension`
- `getNearbyEntities`
- `getNearbyHostiles`
- `getNearestHostile`
- `getNearbyBlocks`
- `getBlockAtFeet`
- `getBlockBelow`
- `getBlockAboveHead`
- `getLightLevel`
- `isInWater`
- `isOnGround`
- `getVelocity`
- `getGoalQueue`
- `getAdvancements`
- `getMemoryAnchors`
- `getThreat`

## World observation (state.json schemaVersion 2)
- Self: pos/yaw/pitch/velocity/onGround/dimension/biome, hp/food, xp, heldItem, weather, time/phase/day/isNight
- Inventory: inventory, 46 slots, equipment, hotbar, freeSlots
- Environment: nearbyEntities, nearbyBlocks, threat, 27 world query results
- Tasks: goal, queue, recentFailures/Completed, failureBreaker, milestones, advancements, blocks43
- Events and evaluation: recentEvents, metrics, eventBus

## Other interface files (game VM <MC_HOME>/bot/)
- events.json / planner-trigger.json / metrics.json / rules.json / experience.json / planner-notes.md / turn-history.json
- plan-queue.json / plan-result.json: planner task queue and execution results
