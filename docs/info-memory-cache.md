# Info-memory cache architecture (INFO_CACHE_ARCH_V1)

Info memory is a cache/temp store, not truth and not experience memory.
Experience (`memory.json`) = lessons, task outcomes, skill stats.
Info (`info-memory.json`, derived from `memory.places` + anchors) = facts the
agent needs to decide without rescanning: what it has, where things are,
what is missing, what is dangerous.

## What is cached, and why

| Category | Contents | TTL / freshness | Verify |
|---|---|---|---|
| self/inventory/equipment | pos, hp/food/oxygen/xp, held, dimension, goal; backpack totals; armor + tool durability | seconds, live | live state |
| nearby/tasks/world | hostiles/animals/NPCs/entities/blocks snapshot; goal/queue/commit; day/time/weather/biome | seconds | entity scan / queue |
| progress | advancements, deaths, base stage, milestones | 1 min | advancement file |
| anchors | home/base/bed/farm/pen/village/mine/shelter/spawn/respawn/death/respawn-chest/table/chest + distance | 30 d | block check on arrival |
| chests/containers/beds/workstations | chest/barrel/shulker/hopper…, beds, table/furnace/enchanting/anvil/brewing… coordinates; chest contents + contentsAt | 30 d; contents 1 d | open container; contents only as fresh as last open |
| resources/crops/water | ores/logs/sand/clay/obsidian/torch/door…; crops/berries/cane/melon…; water/lava | 7 d / 3 d / 30 d | block check; growth on arrival |
| structures/villages | spawner/portal/temple-ruin clues, villager+bell clustering | 90 d / 30 d | clue inference, confirm on site |
| animals/dangers/unreachable | herd points, hostile/lava danger, failed goals | 1 h / 1 d / 15 min | entity scan; retry after expiry |
| stock/food | cross-chest totals, known-contents count, food reserve | with chests | reopen stale chests |
| death | DEATH_INFO_CACHE_V1 last death: pos/dimension, cause/detail/message, goal/skill, vitalsBefore, drops+recoverBy, nearby hostiles/animals/NPCs, enclosed/water/lava, feet/eye/ground blocks, light, biome, world, compact pre-death trail, respawn pos+distance; compact recent<=5 + causeCounts; decision scores (age/dist/dy, dropsState/expire, recoveryScore, hazardScore decaying 24h, confidence) | 7 d (drops ~5 min) | death-event snapshot; verify drops/hazard on arrival |
| recentEffects | just-completed action effects, one entry per domain (food/storage/inventory/gear/shelter/base/farm/mining/resources/exploration/scan/travel/safety/village/portal) | per-domain 30 min–30 d | re-derive on arrival; volatile domains cleared on death |
| tombstones | removed name+coordinate+removedAt (last 200) | — | blocks phantom resurrection |

Every list/chest fact carries `source` (observed/container-open/seen/scan),
`dimension`, `seenAt`, `freshness` (fresh/stale/expired/unknown),
`confidence` (1 decaying to 0.05 over 2×TTL; unknown contents 0.3), and
`expiresAt`. Consumers weigh value × confidence − travel − risk; a stale
far chest is a hypothesis, not stock.

## How it updates

1. Write-through events: blockUpdate (place/break/replace/state-change by
   anyone in loaded chunks) adds/removes/reclassifies immediately and clears
   anchors pointing at removed blocks; entitySpawn/Gone; inventory/held/
   vitals/xp/weather; container open/close (contents recorded per chest);
   death/respawn/dimension; advancement message + file mtime; goal/queue.
2. Signature diff every 500 ms catches what events miss (durability, oxygen,
   queue, day phase, position bucket).
3. Scan reconciliation every 20 s, radius 32: records workstations,
   structures, containers, beds, resources, crops, water/lava, animals,
   hostiles, villagers; prunes nearby cached block facts that no longer
   match the world (explosion, chunk reload, missed events).
4. Flush coalescing: 250 ms merge, ≥1 s between normal writes, urgent
   (death/respawn/container/advancement/goal/block-mutation) immediate.
   Atomic tmp+rename write, `.bak` refreshed each minute; startup falls
   back to `.bak`.

## Invalidation and consistency

- Newest timestamp wins per coordinate; dedupe by name@x,y,z.
- Removal writes a tombstone; re-observing the same fact clears it.
- Far/unloaded facts are kept and marked stale (never deleted on absence of
  evidence); nearby mismatches are pruned (positive evidence of absence).
- Lists cap at 200/category, newest first; expired (>2×TTL) facts drop.
- Read-your-writes in-process; planner reads `state.infoMemory` summary and
  the situation brief, both derived from the same build.
- Verify on arrival: cached coordinates guide travel, but opening, mining,
  sleeping, or fighting re-checks the real block/entity first. A failed
  verification feeds back as removal/tombstone or unreachable.
- Real runtime files never enter the repo; see
  `examples/templates/info-memory.example.json`.

## Completed-action effects (ACTION_INFO_CACHE_V1)

Some completed actions are worth caching because their *effect* is a current
decision fact the agent would otherwise rescan or re-derive: cooked-food
reserve after `cookFood`/`collectFood`, chest/excess after `chestStore`,
fragmentation after `organizeInventory`, best gear after `craftIronGear`,
sealed shelter position, base/bed/farm state, mining depth and haul, explored
32-block buckets, last scan summary. Selection rule: an action is cached only
if completion changes a reusable decision fact (allowlist
`ACTION_INFO_TASK_KEY`); frequent micro-actions (eat, placeTorch, single
dig/place) are not cached because inventory/places/block-mutation events
already cover them.

Anti-stacking design — this is a cache, not a history log (experience history
stays in `memory.taskExperience`/`completedTasks`):

- Keyed upsert: one entry per domain in `memory.actionInfo.effects`, exposed
  as info-memory `recentEffects` and in the planner brief. Repeating a domain
  replaces the entry and only aggregates `count`/`totalGained`.
- Bounds: at most 16 domains, delta text capped, exploration buckets are an
  LRU set capped at 24, per-domain TTL expiry drops stale effects.
- No-op suppression: an identical repeat within 10 minutes updates aggregates
  in memory without save/flush; material changes flush through the existing
  coalesced `touchInfoMemory` path.
- Invalidation: death/respawn/dimension clears volatile carry-bound domains
  (food, inventory, gear, mining, resources, scan, travel, safety); world
  domains (storage, shelter, base, farm, exploration, village, portal)
  survive and keep ageing toward their TTL.

## Decision use and completeness (INFO_DECISION_V1)

Audit (2026-12-16): self/inventory/equipment/progress/world/anchors/
chests+contents/stock/food(vitals)/nearby/tasks/recentEffects were complete
and decision-referenced (live vitals, chest retrieve/store, reserve stock,
planner brief). Gaps found live: resources/crops/water/animals/dangers all
saturated the 200 cap, FIFO eviction let sand/kelp/bat/skeleton spam evict
ores/logs; and those categories were write-only for local skills (only
planner-brief counts), so gatherWood blind-explored instead of walking to a
remembered tree. Fixes: value x freshness retention (`infoFactValue`),
scored `cachedPlaceDecision` (value x confidence - distance - |dy|, expired
excluded, unreachable marks honoured), `gotoCachedPlace` verify-on-arrival
with forget/tombstone on mismatch, wired into gatherLogs (cached logs
before blind explore) and ensureTable (cached table when it cannot craft).
Self also carries enclosed/inWater/onGround/freeSlots/effects/
pendingFurnace/discardZones. Known limits: chest contents only as fresh as
last open (12/17 known live), exhaustion may be null (not exposed by the
client), far facts stay hypotheses until verified on arrival.

## Death facts (DEATH_INFO_CACHE_V1)

The cache also records where death happened, why, and the nearby state.
Before this, info-memory only had `anchors.death` (bare coordinates); cause
lived in `death-review-queue.json` and nearby state only in the 90 s context
ring, so respawn/planner decisions could not cite them from the cache.

- Capture: at the death event, while position/entities/blocks are still the
  death scene — pos/dimension, classified cause/detail + fresh death message
  (stale messages from a previous death are ignored), goal/skill,
  vitalsBefore (hp/food/saturation/oxygen from the last context sample),
  xp/held/offhand, dropped items + `recoverBy` (~5 min), nearby
  hostiles/animals/NPCs within 32 blocks, enclosed/inWater/inLava,
  feet/eye/ground blocks, light/skyLight, biome, time/weather, and a compact
  pre-death trail (hp/food/oxygen/hostile every ~10 s, capped 6 samples).
  Strategy deaths are recorded too, marked `strategy:true` /
  `dropsState:'stored-not-dropped'`.
- Anti-stacking: `memory.deathInfo` holds one full `last` entry replaced each
  death, a compact `recent` list capped at 5, and `causeCounts`; 7 d TTL.
  Experience/lessons stay in `memory.json`; root-cause repair stays in the
  death-review queue.
- Dynamic updates: respawn fills `last.respawn` (pos, dist/dy to death);
  `collectDrops` completing within 16 blocks during the drops window marks
  `recovery.retrievedAt`. Age, distance, drops expiry/state,
  `recoveryScore` and `hazardScore` (nearby hostiles/night/water/lava/cause,
  decaying over 24 h) are computed at read time, never stored stale.
- Decision use: exposed as info-memory `death`, in `state.infoMemory`, and as
  a planner-brief "Last death" line, so drops recovery vs hazard/cause is
  weighed before returning and the same cause is not repeated blindly.
- Legacy deaths before this feature are backfilled from `memory.lastDeath` +
  `memory.deathReviews` with `source:'legacy-backfill'`, `nearby:null`
  (honest unknown) and lower confidence.

## Bed facts (BED_INFO_CACHE_V1)

Placed/known bed positions are in the cache, and whether a bed at a given
spot should be retrieved is priced as information for the agent to judge —
not a prescribed option.

- Capture/dynamic updates: placing, sleeping, and daytime right-click
  (respawn set) record `memory.bed` + `places.bed` with name/color, source
  (anchor/beside/village/sleep/salvage), `placedAt`, `respawnSetAt`,
  `lastSleptAt`; the 20 s scan and block-update mutation record discovered
  beds in `places.beds` without overwriting a placed/village source;
  breaking either half of a bed clears the respawn anchor and tombstones
  the fact; retrieving a bed forgets both halves.
- Anti-stacking: the two blocks of one bed merge into a single known bed,
  preferring the recorded respawn coordinate.
- Decision use: info-memory `bed` (`respawn` + `known` + carried beds /
  wool / planks / canCraftBed / nearest sheep replacement facts), mirrored
  in `state.infoMemory.bed` and a planner-brief "Bed information" line.
  Each bed carries dist/dy from the bot, anchor kind + distance and
  placement (at/near/away from anchor), source, age, nearby danger count,
  light when loaded, and continuous `keepValue` / `retrieveValue` /
  replacement / travel / risk values: respawn value decays away from base
  anchors, replacement cost follows carried beds and same-color wool, and
  travel/risk price retrieval. The agent judges retrieve, keep, sleep, or
  relocate from those facts; the wake-up reclaim primitive only consumes
  the same values locally.
