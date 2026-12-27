// AUDIT1625_INDOOR_TASK_EXPOSURE_V1 (2026-12-27 16:25 Taipei audit):
// hp20/food20 sealed (-97,111,837 then -90,112,834), iron_ingot x2 +
// planks in hand, crafting table placed, yet 08:03-08:32Z logged 60
// low-hp field defers (craftIronGear x18, chestStore x20, mineIron x11,
// smeltIron/organizeInventory/collectDrops) priced as field exits
// against hostiles 22-30 blocks outside the wall (creeper closing ~0
// risk 0.37-0.44, neutral enderman evidence 0.72-0.85 risk 0.083) vs
// benefit 0.024-0.03, although the shield craft scored 13.8. Shield
// blocked all night in a 30s resume loop, crafted only at dawn.
// Fix: price the task's own exposure -- seal geometry x indoor/route
// share x LOS/envelope/breach evidence -- and let indoor value plus
// accumulated sealed deferral cost enter the benefit. Field routes
// leaving the seal stay priced; partial-seal firing gaps keep risk.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1625_INDOOR_TASK_EXPOSURE_V1'), 'marker present')
assert.ok(src.includes("'craftIronGear']) // AUDIT1625"), 'craftIronGear enclosed-safe wired')
assert.ok(src.includes('audit1625TaskExposureNow(taskName, _enc1855)'), 'live facts wired into shelter-exit')
assert.ok(src.includes('__taskDefer1625'), 'sealed deferral tracker wired')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
global.audit1255StallExitDecision = extract('audit1255StallExitDecision')
global.audit1325WatchOpportunityDecision = extract('audit1325WatchOpportunityDecision')
global.hostileObservationInfo = extract('hostileObservationInfo')
global.death237RangedExposureDecision = extract('death237RangedExposureDecision')
global.death252DawnResidualDecision = extract('death252DawnResidualDecision')
global.audit1625TaskExposureDecision = extract('audit1625TaskExposureDecision')
const shelterExitDecision = extract('shelterExitDecision')
const exp1625 = global.audit1625TaskExposureDecision

// (a) Incident replay: sealed, hp20/food20, neutral enderman 24.2
// closing 0 (08:24:03Z risk 0.084 > benefit 0.024) and creeper 25.2
// closing 0 (08:25:37Z risk 0.413 > benefit 0.030): craftIronGear is
// in-place work behind the wall and must proceed, risk << benefit.
const sealedBase = { hp: 20, food: 20, cooked: 3, carriedFood: 3, carriedSatiety: 24, hostileCount: 1, enclosed: true, sealCover: 1, armor: 0, shield: false, weapon: true, los: false, closingSpeed: 0, stillSecs: 120, recentDamageMs: null, nightSpawn: true, tod: 19509, sealedSecs: 600, holdSecs: 600, exposureSecs: 30, taskName: 'craftIronGear', taskValue: 13.8, chestCooked: 0 }
const enderman = shelterExitDecision({ ...sealedBase, hostileName: 'enderman', hostileDist: 24.2, neutralFactor: 0.28 })
assert.strictEqual(enderman.action, 'exit', 'sealed shield craft proceeds vs neutral enderman outside wall ' + JSON.stringify(enderman))
assert.ok(enderman.risk < enderman.benefit / 3, 'risk << benefit ' + enderman.risk + ' vs ' + enderman.benefit)
assert.ok(enderman.taskExposure1625.exposureFactor < 0.15, 'wall leaks only a small share ' + enderman.taskExposure1625.reason)
const creeper = shelterExitDecision({ ...sealedBase, hostileName: 'creeper', hostileDist: 25.2, neutralFactor: 1, taskDeferSecs: 540, taskDeferCount: 9 })
assert.strictEqual(creeper.action, 'exit', 'sealed shield craft proceeds vs creeper 25.2 closing 0 outside wall ' + JSON.stringify(creeper))
assert.ok(creeper.benefit > 0.3, 'shield value enters benefit at its own scale, not 0.03: ' + creeper.benefit)
// Other indoor work proceeds sealed too (smelt/organize were deferred).
for (const t of ['smeltIron', 'organizeInventory', 'craftChain', 'cookFood']) {
  const d = shelterExitDecision({ ...sealedBase, taskName: t, taskValue: null, hostileName: 'creeper', hostileDist: 23.2, neutralFactor: 1 })
  assert.strictEqual(d.action, 'exit', t + ' proceeds sealed vs creeper outside wall ' + JSON.stringify(d))
}

// (b) Counterexample: open field, low hp, creeper close and closing --
// field work still defers; indoor craft in the open at lethal hp with
// a skeleton firing line also still holds (no cover, no discount).
const openField = shelterExitDecision({ hp: 4, food: 8, cooked: 0, hostileName: 'creeper', hostileDist: 6, hostileCount: 1, enclosed: false, sealCover: 0, armor: 0, shield: false, weapon: true, los: true, closingSpeed: 2.0, stillSecs: 0, recentDamageMs: 2000, tod: 8000, exposureSecs: 60, taskName: 'gatherWood', chestCooked: 0 })
assert.strictEqual(openField.action, 'hold', 'open low-hp closing creeper still defers field task ' + JSON.stringify(openField))
const openCraft = shelterExitDecision({ hp: 2, food: 10, cooked: 0, hostileName: 'skeleton', hostileDist: 13, hostileCount: 1, enclosed: false, sealCover: 0, armor: 0, shield: false, weapon: true, los: true, closingSpeed: 0.5, stillSecs: 0, recentDamageMs: 3000, tod: 8000, exposureSecs: 30, taskName: 'craftIronGear', taskValue: 13.8, chestCooked: 0 })
assert.strictEqual(openCraft.action, 'hold', 'open lethal-hp craft in firing line still holds ' + JSON.stringify(openCraft))
assert.ok(openCraft.taskExposure1625.exposureFactor > 0.9, 'no cover, no exposure discount ' + openCraft.taskExposure1625.reason)

// (c) Counterexample: sealed now, but the task route leaves the seal
// (surface mineIron, chest 11 blocks outside as in the incident) --
// route exposure keeps the deferral; a chest inside the seal does not.
const mineOut = shelterExitDecision({ ...sealedBase, taskName: 'mineIron', taskValue: null, routeLeavesSeal: true, hostileName: 'creeper', hostileDist: 24.2, neutralFactor: 1 })
assert.strictEqual(mineOut.action, 'hold', 'sealed mineIron route out still defers vs creeper ' + JSON.stringify(mineOut))
assert.ok(mineOut.taskExposure1625.exposureFactor > 0.8, 'route share charged ' + mineOut.taskExposure1625.reason)
const chestOut = shelterExitDecision({ ...sealedBase, taskName: 'chestStore', taskValue: null, routeDist: 11, routeLeavesSeal: true, hostileName: 'creeper', hostileDist: 21.6, neutralFactor: 1 })
assert.strictEqual(chestOut.action, 'hold', 'chest 11 outside seal still defers ' + JSON.stringify(chestOut))
const chestIn = exp1625({ taskName: 'chestStore', enclosed: true, sealCover: 1, routeDist: 2, routeLeavesSeal: false, hostileName: 'creeper', hostileDist: 21.6, hp: 20 })
assert.ok(chestIn.exposureFactor < 0.2, 'chest inside seal is indoor work ' + chestIn.reason)
const farTable = exp1625({ taskName: 'craftIronGear', enclosed: true, sealCover: 1, routeDist: 30, routeLeavesSeal: true, hostileName: 'creeper', hostileDist: 21.6, hp: 20 })
assert.ok(farTable.exposureFactor > 0.85, 'craft requiring a far outside table is a route, not indoor ' + farTable.reason)

// (d) Partial seal with a firing gap + ranged hostile with LOS:
// indoor risk is discounted but never zeroed (DEATH250 shape), and
// fresh damage / closing at the wall restores pricing continuously.
const partial = exp1625({ taskName: 'craftIronGear', enclosed: false, sealCover: 0.55, los: true, hostileName: 'skeleton', hostileDist: 12, closingSpeed: 0, hp: 20, taskValue: 13.8 })
assert.ok(partial.exposureFactor > 0.4 && partial.exposureFactor < 0.85, 'partial seal + LOS gap keeps real exposure ' + partial.reason)
const partialNoLos = exp1625({ taskName: 'craftIronGear', enclosed: false, sealCover: 0.55, los: false, hostileName: 'skeleton', hostileDist: 12, closingSpeed: 0, hp: 20, taskValue: 13.8 })
assert.ok(partialNoLos.exposureFactor < partial.exposureFactor, 'no LOS prices below firing gap ' + partialNoLos.reason)
const breached = exp1625({ taskName: 'craftIronGear', enclosed: true, sealCover: 1, los: true, hostileName: 'zombie', hostileDist: 3, closingSpeed: 2.3, recentDamageMs: 500, hp: 6, taskValue: 13.8 })
assert.ok(breached.exposureFactor > 0.6, 'fresh damage + closing at wall restores pricing ' + breached.reason)
const partialHold = shelterExitDecision({ hp: 3, food: 10, cooked: 0, hostileName: 'skeleton', hostileDist: 11, hostileCount: 1, enclosed: false, sealCover: 0.55, armor: 0, shield: false, weapon: true, los: true, closingSpeed: 0.3, stillSecs: 0, recentDamageMs: 4000, tod: 16000, nightSpawn: true, exposureSecs: 30, taskName: 'craftIronGear', taskValue: 13.8, chestCooked: 0 })
assert.strictEqual(partialHold.action, 'hold', 'low hp partial-seal firing gap still holds craft ' + JSON.stringify(partialHold))

// Continuity: cover, route distance, deferral accumulation and task
// value all move the price monotonically, no step thresholds.
const covers = [0, 0.3, 0.6, 0.9, 1].map(c => exp1625({ taskName: 'craftIronGear', sealCover: c, enclosed: c > 0.6, hostileName: 'creeper', hostileDist: 24, hp: 20 }).exposureFactor)
assert.ok(covers.every((v, i) => i === 0 || v < covers[i - 1]), 'cover continuous ' + covers)
const routes = [2, 6, 12, 24, 48].map(d => exp1625({ taskName: 'chestStore', enclosed: true, sealCover: 1, routeDist: d, routeLeavesSeal: true, hostileName: 'creeper', hostileDist: 24, hp: 20 }).exposureFactor)
assert.ok(routes.every((v, i) => i === 0 || v > routes[i - 1]), 'route exposure continuous ' + routes)
const defers = [0, 60, 300, 900, 2700].map(s => exp1625({ taskName: 'craftIronGear', enclosed: true, sealCover: 1, hostileName: 'creeper', hostileDist: 24, hp: 20, deferSecs: s, deferCount: s / 30 }).deferCostAdd)
assert.ok(defers.every((v, i) => i === 0 || v > defers[i - 1]), 'deferral cost accumulates continuously ' + defers)
const values = [0, 2, 6, 13.8, 30].map(v => exp1625({ taskName: 'craftIronGear', enclosed: true, sealCover: 1, hostileName: 'creeper', hostileDist: 24, hp: 20, taskValue: v }).benefitAdd)
assert.ok(values.every((v, i) => i === 0 || v > values[i - 1]), 'task value continuous ' + values)
// Legacy callers without task facts keep prior pricing shape.
const legacy = shelterExitDecision({ hp: 1.08, food: 0, cooked: 0, hostileName: 'zombie', hostileDist: 12.6, enclosed: true, stillSecs: 0, los: true, closingSpeed: 2 })
assert.strictEqual(legacy.action, 'hold', 'death107 legacy hold unchanged ' + JSON.stringify(legacy))
assert.strictEqual(legacy.taskExposure1625, null, 'no task facts, no exposure repricing')
console.log('test-audit1625-indoor-task-exposure PASS', JSON.stringify({ enderman: [enderman.risk, enderman.benefit], creeper: [creeper.risk, creeper.benefit], mineOut: [mineOut.risk, mineOut.benefit], partial: partial.exposureFactor }))
