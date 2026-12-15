# Imported skills registry

Imported 2026-12-13. The runtime knowledge base is `<MC_HOME>/bot/knowledge.json` on the game VM; the bot loads it at startup and logs the counts.

## Sources and licenses

- Voyager trial3 public skill library, MineDojo/Voyager commit 55e45a880755d0c8c66ca7fb5fe7962ac8974f89, MIT. The 55 skill names and patterns were audited and rewritten to this bot's interface. The original skills depend on Voyager control primitives (placeItem, smeltItem, mineBlock, exploreUntil, killMob, craftItem) and cannot run directly; nothing was bulk-installed blindly.
- Mindcraft modes reflex-layer design, MIT. Nine reflex modes rewritten with priorities: self_preservation, unstuck, cowardice, self_defense, hunting, item_collecting, torch_placing, elbow_room, idle_staring.
- minecraft-agent-swarm skill list and overlay design reference, MIT.
- JARVIS-1, GITM, DEPS: only memory and error-correction methods imported, no model weights.
- Skulk, haksnbot, ClawCraft, minecraft-builder-skill: not installed directly this round; reasons in the 2026-12-13 skill-pack review below.

## 2026-12-13 skill-pack review and import (round 2)

Installed at pinned versions into `<MC_HOME>/bot` on the game VM (package.json save-exact, --ignore-scripts, backup package.json.bak-skillpacks-20261213), with code integrated into `<workspace>/minecraft/next/bot.js` awaiting batch deployment (patch script `<workspace>/minecraft/skill-packs/apply-patch.py`):

- mineflayer-armor-manager@2.0.1, MIT. Auto-equip armor upgrades on pickup, equipAll. Source audit: no network/eval/install scripts.
- mineflayer-tool@1.2.0, MIT. Picks the best tool by block and enchantments; digBlock prefers it and falls back to the original equipBest on failure.
- mineflayer-collectblock@1.6.0, MIT. Whole-vein gathering via collectVein; full inventory goes to the base chest.
- mineflayer-pvp@1.3.2, MIT. Combat pursuit movement, attack cooldown, shield-blocking creepers; engages only at health ≥14 with a sword against non-creeper/enderman/witch/skeleton targets, otherwise flees as before.
- minecrafthawkeye@1.3.9, ISC. Bow/crossbow projectile aiming; returns fire only with a bow + ≥3 arrows, skeleton at distance 8–32, health ≥12.
- Unimported Mindcraft skills.js parts (MIT) rewritten: tradeWithVillager→tradeVillager (safe policy only: emeralds for food, or crops for emeralds), useItemOnEntity→breedAnimals (feed-breeding cows/sheep/pigs/chickens/rabbits).
- CaYa Bot Panel farm_cycle design (MIT) and minecraft-mcp autoFarm/enchantItem/buildNetherPortal tool designs rewritten: farmCycle (harvest/replant wheat/carrots/potatoes/beetroot), enchantGear (lapis + level gates), buildNetherPortalFrame (frame only, never auto-lights or enters the Nether).
- Planner allowlist gains farmCycle, breedAnimals, tradeVillager, enchantGear, auto-deferred at night.

Verification: grep of the five plugin tarballs' source found no child_process/eval/fetch/install scripts; on the game VM, a mock bot injected all five plugins OK with complete namespaces; next/bot.js passes node --check; mc-bot was not restarted during installation and the livestream stayed at 200. npm audit: 12 moderate (mostly the existing mineflayer/prismarine-auth chain, plus hawkeye's uuid moderate), no high/critical.
Deployment status: the cooldown had elapsed, but when the review finished the bot was underground at night at hp9.5, so per deployment discipline this waits for a safe daytime state and deploys in one batch with inventory management; live combat effectiveness is not yet verified.

Skipped/deferred, with reasons:
- mineflayer-auto-eat@5.0.3 MIT: ESM needs dynamic import and overlaps the existing eatIfNeeded (hunger<18 or health<16); low benefit.
- mineflayer-farm: no such npm package (404); farming uses the farmCycle rewrite instead.
- mineflayer-movement@0.4.4 MIT: PvP movement but unmaintained since 2023, with pathfinder control-conflict risk; the pvp plugin already covers pursuit.
- mineflayer-schem@1.5.2 MIT: strong schematic building, but heavy dependencies and needs a schematic-file source; re-evaluate at the treehouse milestone.
- mineflayer-web-inventory@2.2.1 MIT: needs a new port and has a control surface, violating the no-new-public-port and read-only principles.
- mineflayer-statemachine@1.7.0 MIT: includes an express/socket.io server; the existing queues/circuit breaker already cover it.
- mineflayer-bloodhound@0.0.2: no license indicated; skipped.
- @nxg-org/mineflayer-smooth-look@1.2.4 MIT: overlaps the existing lookAtSmooth.
- Skulk/haksnbot-tools/ClawCraft: MCP/HTTP control surfaces or other people's server settings; they overlap the existing planning loop with too wide a control surface — tool design reference only.
- minecraft-builder-skill: an agent skill that generates NBT structure files, not a bot runtime skill; may reference it for building planning.
- agent-swarm's 57 skills: need an Ollama multi-bot architecture; list reference only, skills already covered by Voyager/Mindcraft.

## Skills rewritten and deployed

- mineThreeIronOre and mineFiveCoalOre rewritten as mineOre, supporting iron_ore, deepslate_iron_ore, coal_ore, deepslate_coal_ore, verifying drops enter the inventory.
- smeltRawIron rewritten as smeltGeneric: furnace smelting with output verification.
- cookRawBeef, cookChicken, cookRawMutton rewritten as cookFood.
- killThreeSheep rewritten as hunt('sheep') plus getWoolBed; wool goes to a bed first.
- craftStoneTools, craftIronPickaxe, craftIronSword, craftShield rewritten into ensureBasics, torches included.
- eatCookedMuttonIfHungry rewritten as eatIfNeeded: eat when hunger <18 or health <16; healing needs hunger of at least 18.
- Mindcraft unstuck rewritten as escapeIfEnclosed: dig out through four sides, two layers, plus the roof.
- General memory: 7-step tech tree, 8 ore heights, 5 mob-response classes, food priorities, gear priorities, 7 death reviews — all structured into knowledge.json.

## Verification results

- knowledge.json passes JSON validation, bot.js passes syntax check, and the post-deployment startup log shows the knowledge import: 55 Voyager skills, 9 Mindcraft reflexes, 7 tech-tree steps, 8 ore heights, 5 mob rules.
- Escape verification: the bot was trapped in the shelter with 0 blocks of exploration movement; after the fix it moved 37.2 blocks away and mined stone successfully.
- After the crafting-chain gate fix, crafting-table placement succeeds, but stone_pickaxe crafting still times out, suspected to be the crafting window not closing; a fix is prepared to deploy at dawn, not by restarting at a dangerous night moment.
- Livestream https://<viewer-host> returns 200 after deployment.

## Inventory management (added 2026-12-13)

- Of Voyager's 55 skills, the inventory-related ones are only equipIronHelmet, equipIronChestplate, equipIronLeggingsAndBoots, equipShield, openChestAndCheckContents, and craftChest — no general organizing/discarding/hotbar-layout skill. That is why the bot never operated its inventory before: the import rewrote only gathering/crafting/smelting/hunting, not the equip series.
- Mindcraft skills.js has equip (auto slot by item type, shield→offhand), discard (bot.toss), and putInChest/takeFromChest/viewChest (openContainer deposit/withdraw), but no auto-organizing policy.
- Rewritten as organizeInventory: auto-wear the best armor (material tier + durability), shield in the offhand, fixed hotbar layout (1 sword, 2 pickaxe, 3 axe, 4 food, 5 torches, 6 blocks, 7 bed/bucket, 8 crafting table/furnace, 9 bow/spare food), merge stacks, drop junk/excess when space is short, store valuables in and retrieve needs from the base chest (only memory.chest/chests near base, never mine chests), craftChest for storage. Added to the planner allowlist; the main loop organizes automatically in daytime periodically (10 minutes) or when space is short/armor can upgrade, and state.json exposes equipment/hotbar/freeSlots.
- Same batch fixes crafted output not entering the inventory: craft() no longer calls closeWindow externally (desync with the Mineflayer craft plugin's internal windowCraftingTable state caused missing-ingredient/missed clicks), output is polled for, and the result slot is rescue-extracted; with cobblestone on hand, go straight to a stone pickaxe and skip the wooden one; fence crafting material checks aligned for 2 crafts (needs 8 planks + 4 sticks).
