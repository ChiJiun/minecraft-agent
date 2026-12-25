// AUDIT1955_OPEN_FIELD_HOLD_COST_V1 (2026-12-25 19:55 Taipei): hp9/food0,
// no carried food, open daylight tod2500->7188, zero displacement 6+ min
// at (-31.3,65,826.5); skeleton 19.3 dy-12 no_los/out_of_range/
// unreachable, closing 0, no fresh damage. Queue chestStore>collectFood>
// farmCycle>animalPen but low-hp field defer looped resumeIn30s on
// chestStore/getWoolBed/organizeInventory/placeTorch at risk 0.189-0.201
// > benefit 0.092 (collectFood circuit-open, huntFood cooling). Root:
// AUDIT1855 hold cost counted only enclosed sealed time (open hold = 0)
// and AUDIT1255 fieldBenefitAdd collapses via its vitals logistic at
// food0. Hold cost now generalises to open zero-displacement hold time
// with an immediate component (open hold buys no cover), separation
// beyond weapon range + vertical/no-LOS evidence, daylight opportunity,
// and a task-independent floor; closing/fresh damage/night/in-range
// geometry still collapse it back to hold.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1955_OPEN_FIELD_HOLD_COST_V1'), 'marker present')
assert.ok(src.includes('holdSecs: +_holdSecs1955'), 'Now wires open hold duration')
assert.ok(src.includes('hostileDy:'), 'Now wires vertical separation')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
global.audit1255StallExitDecision = extract('audit1255StallExitDecision')
global.hostileObservationInfo = extract('hostileObservationInfo')
global.death237RangedExposureDecision = extract('death237RangedExposureDecision')
global.death252DawnResidualDecision = extract('death252DawnResidualDecision')
const shelterExitDecision = extract('shelterExitDecision')

// Live replay geometry. los=true/stillSecs=60 reproduces the logged
// risk ~0.195 (bot.canSeeEntity), the conservative reading; awareness
// reported no_los, tested separately below.
const base = { hp: 9, food: 0, cooked: 0, carriedFood: 0, carriedSatiety: 0, hostileName: 'skeleton', hostileDist: 19.3, hostileDy: -12, hostileCount: 1, enclosed: false, armor: 0, shield: false, weapon: true, los: true, closingSpeed: 0, stillSecs: 60, recentDamageMs: null, secondsToSpawn: 400, tod: 4500, coverValue: 0, chestCooked: 0, exposureSecs: 20, holdSecs: 360 }
for (const taskName of ['chestStore', 'collectFood', 'huntFood', 'getWoolBed', 'organizeInventory', 'placeTorch', 'farmCycle']) {
  const r = shelterExitDecision({ ...base, taskName })
  assert.strictEqual(r.action, 'exit', 'replay releases ' + taskName + ' ' + JSON.stringify(r))
  assert.ok(r.holdCost > 0.15, 'hold cost material ' + taskName + ' ' + r.holdCost)
}
// Forage value exceeds non-food value, both release.
assert.ok(shelterExitDecision({ ...base, taskName: 'collectFood' }).benefit > shelterExitDecision({ ...base, taskName: 'chestStore' }).benefit, 'food task benefit higher')
// Awareness reading (no LOS, unreachable) releases with more margin.
const noLos = shelterExitDecision({ ...base, taskName: 'chestStore', los: false, hostileReachable: false })
assert.strictEqual(noLos.action, 'exit', 'no-los unreachable exits ' + JSON.stringify(noLos))
assert.ok(noLos.benefit - noLos.risk > shelterExitDecision({ ...base, taskName: 'chestStore' }).benefit - shelterExitDecision({ ...base, taskName: 'chestStore' }).risk, 'no-los margin larger')
// Hold cost grows continuously with open hold duration; even a fresh
// open hold prices starvation/daylight (no cover bought by waiting).
const costs = [0, 60, 240, 360, 900].map(holdSecs => shelterExitDecision({ ...base, taskName: 'chestStore', holdSecs }).holdCost)
for (let i = 1; i < costs.length; i++) assert.ok(costs[i] > costs[i - 1], 'holdCost monotonic in holdSecs ' + costs)
assert.ok(costs[0] > 0, 'open hold immediate component ' + costs[0])
// Stall-evidence time also feeds hold duration (zeroProgress path).
assert.ok(shelterExitDecision({ ...base, taskName: 'chestStore', holdSecs: 0, zeroProgress: 10, stallSecs: 360, displacement: 0 }).holdCost > costs[0], 'stallSecs feeds hold cost')

// Counter-cases must still defer (hold).
const hold = (label, over) => assert.strictEqual(shelterExitDecision({ ...base, taskName: 'chestStore', ...over }).action, 'hold', label + ' ' + JSON.stringify(shelterExitDecision({ ...base, taskName: 'chestStore', ...over })))
hold('near skeleton 8 inside bow range', { hostileDist: 8, hostileDy: 0 })
hold('skeleton 13 LOS inside bow range', { hostileDist: 13, hostileDy: 0, los: true })
hold('closing skeleton', { closingSpeed: 2, stillSecs: 0 })
hold('fresh damage', { recentDamageMs: 500 })
hold('night spawn darkness', { nightSpawn: true, secondsToSpawn: 0, tod: 18000 })
hold('night by tod alone', { secondsToSpawn: undefined, tod: 18000 })
hold('carried food can restore regen', { cooked: 3, carriedFood: 3, carriedSatiety: 24 })
hold('fed bot can regen waiting', { food: 19 })
// Enclosed fresh seal keeps AUDIT1855 behaviour (no instant exit);
// enclosed long fruitless hold still exits.
const sealed = { ...base, enclosed: true, hp: 5, food: 6, hostileDist: 21.3, hostileDy: 0, hostileCount: 3, stillSecs: 600, secondsToSpawn: 501, taskName: 'collectFood' }
assert.strictEqual(shelterExitDecision({ ...sealed, sealedSecs: 0, holdSecs: 0 }).action, 'hold', 'fresh seal holds')
assert.strictEqual(shelterExitDecision({ ...sealed, sealedSecs: 859, holdSecs: 859 }).action, 'exit', 'long sealed hold exits')
// Death107/108 and DEATH252 replays unchanged.
assert.strictEqual(shelterExitDecision({ hp: 1.08, food: 0, cooked: 0, hostileName: 'zombie', hostileDist: 12.6, enclosed: true, stillSecs: 0, los: true, closingSpeed: 2 }).action, 'hold', 'death107 hold')
assert.strictEqual(shelterExitDecision({ hp: 0.97, food: 0, cooked: 0, hostileName: 'skeleton', hostileDist: 15, enclosed: true, stillSecs: 0, los: true, closingSpeed: 1 }).action, 'hold', 'death108 hold')
assert.strictEqual(shelterExitDecision({ hp: 10, food: 0, cooked: 0, hostileName: 'creeper', hostileDist: 15.1, hostileCount: 1, enclosed: false, armor: 0, shield: false, weapon: true, los: true, stillSecs: 0, closingSpeed: 1.5, taskName: 'chestStore', exposureSecs: 27, tod: 23300, chestCooked: 0, zeroProgress: 14, stallSecs: 1800, softDigSecs: 1.5, scaffold: 10 }).action, 'hold', 'death252 hold')
console.log('test-audit1955-open-field-hold-cost PASS', JSON.stringify({ replay: shelterExitDecision({ ...base, taskName: 'chestStore' }), costs }))
