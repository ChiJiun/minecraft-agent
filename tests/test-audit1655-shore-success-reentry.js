// AUDIT1655_SHORE_SUCCESS_REENTRY_V1 (2026-12-19 audit-1655, live
// 75d2063d): escapeWater ok=true 8x in 13min on a y63 lip, next task
// re-entered water 1-13s later every time:
//   08:43:37 success (-15.5,63,787.3) -> 08:43:50 nightShelter in water
//   08:46:37 success (-22.1,63,788.7) -> 08:46:38 collectDrops in water
//   08:48:54 success (-15.0,63,787.3) -> 08:49:01 nightShelter in water
//   08:49:32 success (-14.9,63,787.7) -> 08:49:51 craftChain in water
// Root cause: ashore verified = dry feet + eye out + onGround only
// (neighbours fed score, not verdict); shore blacklist priced only
// explore/collectFood; other tasks ran flat liquidCost=12 back in.
// Fix: stability-scored success + reflex walks inland while reachable
// dry ground exists + landing prices liquidCost for ALL tasks,
// scaled by instability/decayed re-entry evidence/age/distance.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1655_SHORE_SUCCESS_REENTRY_V1'), 'marker')
assert.ok(src.includes("shoreSuccessContinuation('escapeWater success')"), 'success tail continues inland')
assert.ok(src.includes("shoreSuccessContinuation('escapeWater already-ashore')"), 'residual ashore call also continues')
assert.ok(src.includes('AUDIT1655: price water for EVERY task'), 'goto prices water for every task')
assert.ok(src.includes('applyShoreReentryMovements(mv, hd)'), 'watchdog re-prices native fresh Movements')
assert.ok(src.includes('water priced for all following tasks (nightShelter/craftChain/collectDrops/gatherWood/explore/collectFood)'), 'blacklist no longer explore/collectFood only')
assert.ok(src.includes('AUDIT1655 re-entry after landing'), 're-entry evidence recorded')
assert.ok(!src.includes('explore/collectFood will not return'), 'old narrow blacklist log gone')

const a = src.indexOf('function shoreSuccessReentryDecision')
const b = src.indexOf('function executionOutcomeDecision', a)
const { decide, liquid } = eval('(() => { ' + src.slice(a, b) + '; return { decide: shoreSuccessReentryDecision, liquid: shoreReentryLiquidCost } })()')

// Replay the four lip landings: verified dry on y63 lip, 1 dry neighbour,
// 2 water neighbours, some reachable inland dry cells. None may report
// stable_ashore (the old false finish); each must walk inland, and the
// liquid price facing the next task must rise with re-entry evidence so
// nightShelter/collectDrops/craftChain routes prefer dry ground.
const lip = { verified: true, dryStandableNeighbours: 1, waterNeighbours: 2, inlandDryCells: 8, inlandDepth: 2 }
let prevCost = 0
for (const [ts, nextTask, evidence] of [
  ['08:43:37', 'nightShelter', 1], ['08:46:37', 'collectDrops', 2],
  ['08:48:54', 'nightShelter', 3], ['08:49:32', 'craftChain', 4]]) {
  const d = decide({ ...lip, reentryEvidence: evidence })
  assert.strictEqual(d.action, 'walk_inland', ts + ' lip landing must continue inland before ' + nextTask + ', got ' + d.reason)
  assert.ok(d.liquidCost > 40, ts + ' next-task water price well above flat 12, got ' + d.liquidCost)
  assert.ok(d.liquidCost >= prevCost, ts + ' price monotonic in re-entry evidence')
  prevCost = d.liquidCost
}
// First landing with no prior evidence still walks inland (not stable).
assert.strictEqual(decide({ ...lip, reentryEvidence: 0 }).action, 'walk_inland')
// Genuine inland stance: stable, price back near base.
const inland = decide({ verified: true, dryStandableNeighbours: 4, waterNeighbours: 0, inlandDryCells: 40, inlandDepth: 6, reentryEvidence: 0 })
assert.strictEqual(inland.action, 'stable_ashore'); assert.ok(inland.liquidCost < 20, 'stable inland liquidCost near base: ' + inland.liquidCost)
// Isolated 1-cell lip with no inland ground: ashore accepted (no infinite
// escape loop) but water stays expensive for the next task.
const island = decide({ verified: true, dryStandableNeighbours: 0, waterNeighbours: 3, inlandDryCells: 1, inlandDepth: 0, reentryEvidence: 2 })
assert.strictEqual(island.action, 'ashore_no_inland'); assert.ok(island.liquidCost > 60)
// Wet feet never success, whatever the neighbours say.
assert.strictEqual(decide({ verified: false, dryStandableNeighbours: 4, waterNeighbours: 0, inlandDryCells: 40, inlandDepth: 6 }).action, 'not_ashore')
// Price decays with age and distance from the landing; contact hostile
// discounts toward base (fleeing hits outweighs wet feet), never below it.
const fresh = liquid({ stability: 0.3, reentryEvidence: 2, ageSec: 5, distFromLanding: 1, hostileDist: 999 })
assert.ok(liquid({ stability: 0.3, reentryEvidence: 2, ageSec: 900, distFromLanding: 1 }) < fresh, 'age decay')
assert.ok(liquid({ stability: 0.3, reentryEvidence: 2, ageSec: 5, distFromLanding: 80 }) < fresh, 'distance decay')
const fleeing = liquid({ stability: 0.3, reentryEvidence: 2, ageSec: 5, distFromLanding: 1, hostileDist: 1 })
assert.ok(fleeing < fresh && fleeing >= 12, 'hostile discount bounded at base: ' + fleeing)
// Required stability rises continuously with evidence (reflex parameter).
assert.ok(decide({ ...lip, reentryEvidence: 3 }).requiredStability > decide({ ...lip, reentryEvidence: 0 }).requiredStability)
console.log('test-audit1655-shore-success-reentry PASS lipCost@ev4=' + prevCost + ' inland=' + inland.liquidCost + ' island=' + island.liquidCost + ' fleeing=' + fleeing)
