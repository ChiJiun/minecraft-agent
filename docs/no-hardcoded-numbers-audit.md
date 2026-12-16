# No hardcoded numeric strategy rules — audit (NO_HARDCODED_NUMBERS_V1)

2026-12-16 user ruling: invented numeric rules must all be fixed. Give the
agent information, principles and rules to judge; user-suggested strategies
are reference only, never encoded as fixed choices.

## Classification

- **A — game-mechanism facts, keep, labelled mechanism**: recipe costs
  (shield 1 iron + 6 planks, bed 3 same-colour wool + 3 planks, chest
  8 planks, torch 1 coal + 1 stick = 4, 1 coal smelts 8), hunger/saturation/
  regen (18 slow, 20+saturation fast, sprint needs hunger > 6, starvation
  1 HP/4 s), oxygen (~15 s / 10 bubbles), damage/speed/tool tiers and
  harvest drops, light level 0 spawning / torch light 14, spawn tod by
  weather, fall damage from 4 blocks, reach 4.5, breeding needs 2 adults,
  death drops despawn 5 min in loaded chunks.
- **B — invented quotas/thresholds/targets, remove or convert to
  continuous information**: stock targets, "count >= N stop/start", fixed
  keep levels, fixed session/distance/time gates posing as decisions,
  skill admission thresholds, binary 01 judgments.
- **C — safety/engineering parameters, keep, labelled not-strategy**:
  timeouts, retries, cooldowns, circuit breakers, anti-deadlock guards,
  plan-size/session runaway caps, heartbeat/publish intervals, deploy
  safety checks, viewer/traffic caps, dedup windows.

## Found and fixed in this batch

Bot (`src/bot/bot.js`):
- Iron stop quota in queue + main-loop fallback ("iron < 6 mine, >= 6
  stop") → iron marginal value vs session effort; recipe-cost sums
  (pickaxe 3 + sword 2) kept as A information after a failed session.
- Torch/stick/plank top-up quotas in ensureBasics and productive-wait
  ("torches to 16, sticks to 8, planks to 16") → batch priced by
  carried-stock marginal value vs stick/plank opportunity cost.
- Coal branch hp>=12 + torch<4 gate → torch vs iron marginal value.
- gatherLogs/mineStone session targets → effort caps (C) with marginal
  value able to stop earlier; goal text shows marginal value.
- KB checks seed-reserve (seeds<8) and bread-chain (cooked==0) binary
  steps → continuous decay in stock.
- Treehouse plank-count refusal → partial build with available planks;
  structure material need is design, not a stock quota.

Mindcraft overlay/harness/profile:
- Food 8+16 residue in survival skill label/provides → marginal value.
- Harness `validateTasks` dropped planner `n/count` and deduped repeated
  tasks, forcing executor session defaults → `n` preserved/clamped,
  chain repeats kept, only adjacent exact duplicates collapse; planner
  prompt may choose session effort from stock/gap/marginal/time/risk.
- Skill session count minimums (collectSeeds 12, collectDrops 4,
  craftTorches 4, explore 10) → min 1; max labelled engineering runaway
  cap (C), default labelled fallback only, never a stock quota.
- Skill admission preconditions (animalPen fences>=12, treehouse
  planks>=40, dragon arrows>=32+hp>=18, bridge/starterBase hp>=12) →
  removed as gates; size/hp/arrows are risk information, recipe costs A.
- `profiles/muse.json` re-enabled stock modes that surv_* replaces
  (self_preservation/unstuck/self_defense/hunting/item_collecting/
  torch_placing/elbow_room) with their binary thresholds → all off.
- Offhand hp/food/distance thresholds → continuous scores from
  hp/food/nearest-hostile distance/night context.
- Night plan handling held the whole plan for one outdoor task →
  per-task deferral at spawn darkness, deferred ids logged.

Knowledge base / docs / skill:
- KB stage gates, shelter block-count safety, fight hp threshold,
  food-backup count, nether admission list → continuous cost/risk/
  marginal-value wording; meta rule added: numbers in examples are
  situation context or mechanism facts, never quotas.
- Planner detail: iron admission numbers, excess-supply counts, seed
  keep counts, night tier checklists, anchor radius bans → information
  and marginal-value wording.
- Skill principle: no new invented numeric strategy rules; only A
  (labelled mechanism) and C (labelled safety/engineering).

Second batch (bot.js slice audit): subgoal-spec count quotas removed
(object/tool only, amount judged); chest-retrieval `want()` top-up caps
(cooked 8/coal 8/torch 16/iron 6/stick 8) converted to marginal decay
scales with diminishing useful value; junk keep levels scaled by
free-slot pressure and food marginal value; env outdoor penalty step
cliffs and done=-20 steps converted to continuous decay / zero gap
value; night capability fake tier (fieldReady constant) replaced by a
continuous capabilityScore, tier is display label only, missing list is
facts with values.

Previously fixed, verified not regressed: FOOD_INFO_V1 (food 4+8 / 8+16),
MATERIAL_INFO_V1 (wood/stone/coal/iron/torch/block/stick targets),
NIGHT_OPPORTUNITY_INFO_V1 (iron>=6 night return).

## Retained, with reason

- A mechanism numbers above, wherever they appear (recipes, hunger/
  oxygen/light/tool-tier/damage/speed facts).
- C parameters: skill timeouts, circuit-breaker thresholds/backoff,
  cooldowns, commit minimums (anti-thrash), plan max 6, session count
  max caps, heartbeat/publish/queue intervals, plan age cap, deploy
  danger check, viewer caps, danmaku dedup/SLA. These bound engineering
  behaviour; they do not decide strategy.
- Structure-design material needs (starter-base walls, treehouse
  platform) derived from the chosen geometry; building partial
  structures with available material is allowed.
- Score comparison points where a continuous value is priced against
  session effort (e.g. marginal value vs one more batch/trip). These are
  effort prices, documented as such, not stock targets; the underlying
  value decays continuously and never reaches a hard "full".
- Safety reflex triggers with mechanism basis (drowning oxygen budget,
  creeper fuse distance, fire/lava escape, fall-damage prediction).

Third batch (mainline/mining/combat): main-line binary ladder ->
`mainlineArgmaxDecision` single argmax table (per-item gap value +
switching-cost incumbent bonus; stage is display label only, boldDecision
no longer emits a nextTask dispatch). Mining guidance removed as local
dispatch: planQueue no longer pushes mineIron/staircaseMine/mineCoal,
nightRoutine/nightWork/mainLoop fallback no longer run mining or set
count+6 / n||6 targets; iron/coal stock, marginal value, pick durability,
night opportunity and the main-line gap table go to the planner brief
(`miningInfoBriefLine`) and the planner queues mining with its own n
(session effort priced by marginal value when n is absent, cap is C).
Absolute score cutpoints in planQueue -> same-table relative ranking.
Fixed sessions: COMMIT_MIN table -> `sessionCommitDecision` (marginal
value x danger), collectFood deadline and explore distance priced by
food/hp facts. Combat hard gates (hp<=4, winChance<0.4, surround>=1.15,
approach utility cutpoint) -> `threatScoreDecision` continuous threat
(distance/approach/damage/LOS/height/defence/vulnerability) plus
expected-utility argmax over fight/approach/watch/flee/barrier/digIn/
fleeEat. Safety reflexes (water, seal, flee execution) unchanged.

## Still to fix (next batches, in priority order)

1. Remaining absolute cutpoints outside planQueue (food-core/storage/
   bed-home score comparisons in mainLoop, envTaskScore consumers) ->
   same-table relative comparison; reflex trigger distances in survival
   modes/offhand hysteresis -> reuse threatScoreDecision.
2. KB/docs worked examples that read as general rules (fixed keep
   amounts, stage reference counts, tier lists in strategy guides) →
   label as situation examples or extract the continuous principle;
   synchronise the duplicated skill-library copies to one source.
3. Brief display cutoffs that hide boundary values from the planner →
   always show the number, truncate only by ranking.
4. Planner trigger cooldown/queue-length gates → event-driven replanning
   primary, time cooldown secondary.
5. Verify predicates using absolute values (explore displacement,
   unstuck height, eat-to-18) → delta verification.
6. Marginal-value formula coefficients are uncalibrated → document and
   calibrate from death/hunger outcomes so coefficients do not become
   hidden quotas.

Regression guard: `tests/test-no-hardcoded-numbers.js`.
