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
