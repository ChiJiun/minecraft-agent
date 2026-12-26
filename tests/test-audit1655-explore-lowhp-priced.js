// AUDIT1655_EXPLORE_LOWHP_PRICED_V1 + AUDIT1655_DUSK_HOLD_COST_V1 +
// AUDIT1655_NOHIT_GEOM_INHERIT_V1 (2026-12-26 16:55 Taipei): hp3.5/food0
// open daylight Day942, zero displacement (-39.5,83,797.5) from 08:55Z,
// goal Eat, food income zero. AUDIT1355 cliff-prey fallback priced
// shelter-exit=exit (daylight 0.73) and called explore(32, relocate),
// which explore's binary gate cancelled outright: hp<8 and any hostile
// within 16 (neutral enderman 12, below-cliff skeleton 14.3 dy~-11
// closing 0, no landed hit in 4+ minutes). The same gate would cancel
// AUDIT1625's priced low-hp relocate. Two pricing gaps fed it: hold
// opportunity cost decayed with secondsToSpawn/300 toward dusk
// (benefit 0.42 -> 0.17 pre-dusk), and DEATH260 pack rotation to a
// second skeleton reset no-hit evidence to its 39s observation
// although the bot had stood exposed at that spot for minutes.
// Fixes are continuous information only: explore prices the same
// shelter-exit evidence (relocate carries collectFood benefit, filler
// explore's; hold still cancels), hold cost stays priced through the
// usable day and collapses only in spawn darkness, and position
// exposure inherits no-hit evidence scaled by firing-line geometry.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
for (const marker of ['AUDIT1655_EXPLORE_LOWHP_PRICED_V1', 'AUDIT1655_DUSK_HOLD_COST_V1', 'AUDIT1655_NOHIT_GEOM_INHERIT_V1']) {
  assert.ok(src.includes(marker), marker + ' present')
}
assert.ok(!src.includes("log('[explore cancelled] low HP and hostile approaching"), 'binary explore cancel removed')
assert.ok(src.includes("shelterExitDecisionNow(purpose === 'filler' ? 'explore' : 'collectFood')"), 'explore gate prices shelter-exit by purpose')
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

// Live replay: skeleton 14.3 below cliff, hp3.5/food0, hold ~240s.
const base = { hp: 3.5, food: 0, cooked: 0, carriedFood: 0, carriedSatiety: 0, hostileName: 'skeleton', hostileDist: 14.3, hostileDy: -11, hostileCount: 3, enclosed: false, armor: 0, shield: false, weapon: true, los: true, closingSpeed: 0, stillSecs: 218, recentDamageMs: null, secondsToSpawn: 318, tod: 6836, coverValue: 0, chestCooked: 0, exposureSecs: 24, holdSecs: 240, sealedSecs: 0, taskName: 'mineStone' }
// Relocate (collectFood benefit) releases; non-food work may still hold.
assert.strictEqual(shelterExitDecision({ ...base, taskName: 'collectFood', exposureSecs: 50 }).action, 'exit', 'relocate releases ' + JSON.stringify(shelterExitDecision({ ...base, taskName: 'collectFood', exposureSecs: 50 })))
// Dusk hold cost: benefit no longer collapses pre-dusk; food relocate
// still releases at secondsToSpawn=100, night spawn darkness holds.
const preDusk = shelterExitDecision({ ...base, taskName: 'collectFood', exposureSecs: 50, secondsToSpawn: 100, tod: 11196 })
assert.strictEqual(preDusk.action, 'exit', 'pre-dusk food relocate releases ' + JSON.stringify(preDusk))
assert.strictEqual(preDusk.holdDaylight1655, 1, 'hold daylight priced through usable day')
const middayBenefit = shelterExitDecision({ ...base, taskName: 'collectFood', exposureSecs: 50 }).benefit
assert.ok(preDusk.benefit > middayBenefit * 0.7, 'benefit does not collapse pre-dusk ' + preDusk.benefit + ' vs ' + middayBenefit)
const night = shelterExitDecision({ ...base, taskName: 'collectFood', exposureSecs: 50, nightSpawn: true, secondsToSpawn: 0, tod: 18000 })
assert.strictEqual(night.action, 'hold', 'spawn darkness holds')
assert.ok(night.holdDaylight1655 < 0.1, 'hold cheap in spawn darkness')
// Pack rotation: a newly rotated hostile inherits position exposure
// scaled by doubtful-line geometry; flat LOS inherits nothing.
const rotated = shelterExitDecision({ ...base, stillSecs: 39, holdSecs: 300 })
assert.ok(rotated.noHitSecs >= 200, 'below-cliff line inherits no-hit exposure ' + rotated.noHitSecs)
const flat = shelterExitDecision({ ...base, stillSecs: 39, holdSecs: 300, hostileDy: 0, hostileDist: 13 })
assert.ok(flat.noHitEvidence < 0.05, 'flat LOS inherits no evidence ' + flat.noHitEvidence)
assert.strictEqual(flat.action, 'hold', 'flat LOS skeleton holds')
// Counter-cases must still cancel/hold.
const hold = (label, over) => assert.strictEqual(shelterExitDecision({ ...base, taskName: 'collectFood', exposureSecs: 50, ...over }).action, 'hold', label + ' ' + JSON.stringify(shelterExitDecision({ ...base, taskName: 'collectFood', exposureSecs: 50, ...over })))
hold('skeleton closing', { closingSpeed: 2, stillSecs: 0 })
hold('fresh damage landed', { recentDamageMs: 1000 })
hold('fresh sighting, no hold earned', { holdSecs: 0, stillSecs: 0 })
hold('near flat LOS skeleton 8', { hostileDist: 8, hostileDy: 0, los: true })
hold('low-hp contact zombie', { hostileName: 'zombie', hostileDist: 3, hostileDy: 0, los: true, closingSpeed: 1.5, stillSecs: 0, holdSecs: 0 })
console.log('test-audit1655-explore-lowhp-priced PASS preDusk risk', preDusk.risk, 'benefit', preDusk.benefit, 'rotatedNoHit', rotated.noHitSecs)
