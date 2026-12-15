# Muse main-line dragon kill → all-advancements challenge (goal system)

**Decided 2026-12-14: beating the game and killing the dragon is the important main line first; all-advancements cleanup only after the dragon dies.**
The ultimate goal of all 105 advancements is unchanged, but ordering is main-line first: iron → diamond/enchanting → Nether fortress → Eyes of Ender → dragon kill. Side lines (farming/villagers/building/redstone/checklists/challenges) only in passing or filling waits, never dedicated trips that slow the main line.
The HUD shows "Main-line dragon kill | All-advancements challenge Day X | Advancements n/105 | Current goal" (rendered in Chinese on stream).

## Multi-line milestone tree (ordered by prerequisites; the planner picks tasks from this)

### Line A: Survival gear (story trunk)
Stone tools → iron ingots → iron armor/shield → iron pickaxe → diamond armor → enchanting → Eyes of Ender → enter the End
- Prerequisites: bed, food stock, and torch lighting are every line's floor; survival outranks advancements.

### Line B: Building and base
Shelter → treehouse main house (birch-forest theme) → storage/chests → lighting and fencing → lighthouse lookout → map wall
- Serves advancements: sleep_in_bed, summon_iron_golem, hero_of_the_village (village defense).

### Line C: Farm and agriculture (husbandry)
Wheat field plant_seed → breeding breed_an_animal → taming → fishing → honey → breed every pair / complete catalogue / balanced diet
- Animal pen and sugarcane/carrot/potato fields first; expand only after food self-sufficiency.

### Line D: Redstone and automation
Redstone lamp light_up → crafters → automatic farms (iron/experience) → beacon create_beacon/full_beacon
- Prerequisites: iron gear, redstone dust supply, a formed base. Mechanisms small first, then big; expand only what is verifiable.

### Line E: Nether
Portal → fortress/bastion → blaze rods/wither skeleton skulls → brewing → summon the Wither → netherite armor → explore all biomes
- Prerequisites: diamond gear, shield, food, fire resistance. Death is expensive; do not enter under-geared.

### Line F: End and dragon fight
Eye of Ender location → enter the End → kill_dragon → dragon egg/breath → End city/elytra → respawn the dragon
- Prerequisites: enchanted diamond gear, bow and arrows, slow falling, ender pearls. **The dragon fight is the first main line's endpoint; after the kill, switch to all-advancements cleanup.**

### Line G: Enchanting and villagers
Enchanting table → villager trade → cure a zombie villager → hero of the village → librarian trade chain
- Serves every line: experience, enchanted books, emerald economy.

### Line H: Adventure and challenges
Kill mobs/shoot bow/crossbow → totem → monster hunter (kill every mob) → adventurous time (all biomes) → trial chambers/mace
- Challenge-frame advancements come after full gear; never die for an advancement.

## Advancement data and display

- Data source: the server's `world/advancements/<muse uuid>.json`; the bot reads it every 30 seconds and writes state.json `advancements` (done/doneCount/total/byTab/recent/next/recipesDone), synced to status.json for the livestream page. Recipe advancements (recipes/*) do not count toward the 105 and are counted separately as recipesDone.
- Advancement definitions (category/parent/icon/frame/name and description) are embedded in the livestream page, consistent with the bot's ADV_IDS list; keep both sides in sync when the list changes.
- Panel: L key / 🏆 button, vanilla layout — category tabs (Minecraft/Nether/End/Adventure/Husbandry), advancement-tree connectors, normal square/goal round/challenge star frames, completed entries checked and lit, hover name/description, read-only.

Guide strategy (stage thresholds, ore heights, villager/Nether/dragon tactics, applied vs pending) is in `references/strategy-guide.md`; the planner reads it before scheduling the curriculum.

## Planning principles

- The curriculum's main line is beating the game and killing the dragon: main-line progress scoring outranks advancement unlock counts, side lines only in passing/filling waits; survival/bed/food/tool gaps always jump the queue.
- When scheduling projects (building/automation/redstone/farming), state which advancement they serve; completion is verified by advancement unlock or log evidence, never by "it was built".
- Split every project into verifiable small tasks, compute materials first, and finish continuously; dying with a full inventory is not cool.

The all-advancements dependency graph, batch order, risk/cost scoring, and next task chains are in `references/advancement-route.md`; the planner reads that file first to re-rank next candidates before scheduling the curriculum.

## YouTube livestream: abandoned (user decision, 2026-12-14)

- The user decided on 2026-12-14 to abandon YouTube streaming: no GPU, and software rendering cannot keep the push stream stable.
- No more stream-push scheduling, no mc-yt.service installation, no stream-key requests; the original 2026-12-14 22:40 livestream-permission check schedule (mc-yt-live-enable) is removed/archived and will not run.
- The RTMP prototype (yt-push.sh local sink test) is kept as historical record only, not a TODO or milestone.
- The livestream mainstay remains the smooth <viewer-host> viewer (default) plus the real-view option.
- Unless the user explicitly asks again, no planning/audit/space refresh may list YouTube streaming as a TODO, nextStep, or "awaiting launch" state; the task-space YT status permanently shows "abandoned" (in Chinese).
