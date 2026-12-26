// AUDIT0825_OPEN_IDLE_HOLD_COST_V1 (2026-12-26 08:25 Taipei): dawn exit
// hp15/food9, no tools/food/armor, creeper stationary 12 blocks closing 0
// in open daylight; gatherWood low-hp-deferred every 30s all morning
// (risk 0.377->0.197 vs benefit 0.089->0.118), flee watch no-action, zero
// displacement, then water fall, food 13->7, zero income. Open-field hold
// buys no cover; idle exposure + lost daylight now price continuously
// into benefit, collapsing on closing/fresh damage/night/regen-feasible.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT0825_OPEN_IDLE_HOLD_COST_V1'), 'marker present')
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

const base = { hp: 15, food: 9, cooked: 0, carriedFood: 0, carriedSatiety: 0, hostileName: 'creeper', hostileDist: 12, hostileDy: 0, hostileCount: 2, enclosed: false, armor: 0, shield: false, weapon: false, los: true, closingSpeed: 0, recentDamageMs: null, secondsToSpawn: 600, tod: 1500, coverValue: 0, chestCooked: 0, exposureSecs: 74, taskName: 'gatherWood' }
// Fresh dawn exit still holds; proven-stationary open idle releases.
assert.strictEqual(shelterExitDecision({ ...base, holdSecs: 0, stillSecs: 0, tod: 800 }).action, 'hold', 'fresh dawn holds')
assert.strictEqual(shelterExitDecision({ ...base, holdSecs: 60, stillSecs: 60, tod: 1400 }).action, 'hold', '1min idle holds')
const released = shelterExitDecision({ ...base, holdSecs: 300, stillSecs: 300, tod: 3800 })
assert.strictEqual(released.action, 'exit', '5min stationary open idle releases ' + JSON.stringify(released))
assert.ok(released.openIdleCost > 0.1, 'open idle cost material ' + released.openIdleCost)
const costs = [0, 60, 180, 300, 600].map(holdSecs => shelterExitDecision({ ...base, holdSecs, stillSecs: holdSecs }).openIdleCost)
for (let i = 1; i < costs.length; i++) assert.ok(costs[i] > costs[i - 1], 'openIdleCost monotonic ' + costs)

// Counter-cases collapse back to hold even after long idle.
const long = { ...base, holdSecs: 600, stillSecs: 600, tod: 6800 }
const hold = (label, over) => assert.strictEqual(shelterExitDecision({ ...long, ...over }).action, 'hold', label + ' ' + JSON.stringify(shelterExitDecision({ ...long, ...over })))
hold('closing creeper', { closingSpeed: 2, stillSecs: 0 })
hold('fresh damage', { recentDamageMs: 500 })
hold('night spawn darkness', { nightSpawn: true, secondsToSpawn: 0, tod: 18000 })
hold('near creeper 5', { hostileDist: 5 })
hold('enclosed fresh seal', { enclosed: true, holdSecs: 0, stillSecs: 0, sealedSecs: 0 })
assert.strictEqual(shelterExitDecision({ ...long, cooked: 3, carriedFood: 3, carriedSatiety: 24 }).openIdleCost, 0, 'regen-feasible carried food zeroes idle cost')
assert.strictEqual(shelterExitDecision({ ...long, food: 19 }).openIdleCost, 0, 'fed bot zeroes idle cost')
// Death252 replay unchanged (closing creeper at dawn, chestStore climb).
assert.strictEqual(shelterExitDecision({ hp: 10, food: 0, cooked: 0, hostileName: 'creeper', hostileDist: 15.1, hostileCount: 1, enclosed: false, armor: 0, shield: false, weapon: true, los: true, stillSecs: 0, closingSpeed: 1.5, taskName: 'chestStore', exposureSecs: 27, tod: 23300, chestCooked: 0, zeroProgress: 14, stallSecs: 1800, softDigSecs: 1.5, scaffold: 10 }).action, 'hold', 'death252 hold')
console.log('test-audit0825-open-idle-hold-cost PASS', JSON.stringify({ released, costs }))
