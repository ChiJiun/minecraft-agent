// AUDIT1355_NO_HIT_RESIDUAL_DECAY_V1 + AUDIT1355_CLIFF_PREY_FALLBACK_V1
// (2026-12-26 13:55 Taipei): deaths262 hp6.5/food0, zero displacement
// (-54.5,81,804.5) across two dawns, skeleton stationary 10.4-10.5
// closing 0.0 no fresh damage; low-hp field defer 74x risk ~0.45 >
// benefit (collectFood 0.35 decaying, others 0.12-0.28), daylight
// burned with zero food income. AUDIT1955 fixed beyond-range; inside
// the bow envelope effDist=0, benefit saturated and risk floored
// (stillFactor >=0.35, constant DEATH252 residual 0.20/riskAdd 0.08)
// however long no hit landed. No-hit observation x doubtful-line
// geometry (no LOS / vertical separation / enclosed) x daylight x
// calm now decays ranged risk + residual, and starvation/daylight
// waiting cost grows into benefit. collectFood cliff prey
// (chicken@y99/sheep@y111, own y81) failed 0s 4x burning circuit:
// priced area-switch fallback, else policy defer not failure.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1355_NO_HIT_RESIDUAL_DECAY_V1'), 'marker present')
assert.ok(src.includes('AUDIT1355_CLIFF_PREY_FALLBACK_V1'), 'fallback marker present')
assert.ok(src.includes('__huntEnvDefer'), 'hunt publishes environment signature')
assert.ok(src.includes('memory.fieldHold1955'), 'field hold anchor persists across restart')
assert.ok(src.includes('__escapeDigCommitLog'), 'escape dig commit log throttled')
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
const audit1355FoodFallbackDecision = extract('audit1355FoodFallbackDecision')

// Live replay fit: risk 0.452 > benefit 0.352 was dy~-5, hold ~120s,
// still ~300s, los reading true (canSeeEntity eye ray), daylight.
const base = { hp: 6.5, food: 0, cooked: 0, carriedFood: 0, carriedSatiety: 0, hostileName: 'skeleton', hostileDist: 10.4, hostileDy: -5, hostileCount: 2, enclosed: false, armor: 0, shield: false, weapon: true, los: true, closingSpeed: 0, stillSecs: 300, recentDamageMs: null, secondsToSpawn: 500, tod: 1000, coverValue: 0, chestCooked: 0, exposureSecs: 50, holdSecs: 600, sealedSecs: 0, taskName: 'collectFood' }
const replay = shelterExitDecision(base)
assert.strictEqual(replay.action, 'exit', 'replay releases collectFood ' + JSON.stringify(replay))
assert.ok(replay.noHitEvidence > 0.3, 'no-hit evidence material ' + replay.noHitEvidence)
assert.ok(replay.waitCost1355 > 0.1, 'waiting cost priced ' + replay.waitCost1355)
assert.ok(replay.residual252.residual < 0.2, 'residual decayed below constant 0.20 ' + replay.residual252.residual)
// A position-changing / food task releases too, food value highest.
for (const taskName of ['collectFood', 'gatherWood', 'explore', 'collectSeeds']) {
  assert.strictEqual(shelterExitDecision({ ...base, taskName }).action, 'exit', 'releases ' + taskName)
}
assert.ok(shelterExitDecision(base).benefit > shelterExitDecision({ ...base, taskName: 'mineIron' }).benefit, 'food task benefit highest')
// No-LOS awareness reading releases with more margin; enclosed too.
assert.ok(shelterExitDecision({ ...base, los: false }).benefit - shelterExitDecision({ ...base, los: false }).risk > replay.benefit - replay.risk, 'no-los margin larger')
assert.strictEqual(shelterExitDecision({ ...base, enclosed: true, sealedSecs: 900 }).action, 'exit', 'enclosed long hold releases')
// Evidence accumulates continuously: risk falls, benefit rises with hold.
const risks = [0, 120, 600, 1800].map(holdSecs => shelterExitDecision({ ...base, holdSecs, stillSecs: 0 }).risk)
for (let i = 1; i < risks.length; i++) assert.ok(risks[i] < risks[i - 1], 'risk decays with no-hit hold ' + risks)
const benefits = [0, 120, 600, 1800].map(holdSecs => shelterExitDecision({ ...base, holdSecs }).benefit)
for (let i = 1; i < benefits.length; i++) assert.ok(benefits[i] > benefits[i - 1], 'benefit grows with waiting ' + benefits)
// Fresh sighting still defers: evidence must be earned.
assert.strictEqual(shelterExitDecision({ ...base, holdSecs: 0, stillSecs: 0 }).action, 'hold', 'fresh in-range skeleton holds')

// Counter-cases must still defer.
const hold = (label, over) => assert.strictEqual(shelterExitDecision({ ...base, ...over }).action, 'hold', label + ' ' + JSON.stringify(shelterExitDecision({ ...base, ...over })))
hold('skeleton closing', { closingSpeed: 2, stillSecs: 0 })
hold('fresh damage landed', { recentDamageMs: 1000 })
hold('near flat LOS skeleton 8', { hostileDist: 8, hostileDy: 0, los: true })
hold('flat LOS skeleton 13 (AUDIT1955 counter)', { hostileDist: 13, hostileDy: 0, los: true, hp: 9 })
hold('night spawn darkness', { nightSpawn: true, secondsToSpawn: 0, tod: 18000 })
hold('low-hp contact zombie', { hostileName: 'zombie', hostileDist: 3, hostileDy: 0, los: true, closingSpeed: 1.5, stillSecs: 0, holdSecs: 0 })
hold('creeper closing residual (DEATH252 scene)', { hostileName: 'creeper', hostileDist: 12.8, hostileDy: 0, los: true, closingSpeed: 2.5, stillSecs: 0, hp: 10, tod: 23300, secondsToSpawn: 60, taskName: 'chestStore', exposureSecs: 27 })
// DEATH252 residual unchanged without no-hit evidence / when closing.
const creepNoEvidence = global.death252DawnResidualDecision({ hp: 10, food: 0, hostileName: 'creeper', hostileDist: 12.8, closingSpeed: 2.5, taskName: 'chestStore', exposureSecs: 27, tod: 23300, prospectiveExit: true })
const creepClosingNoHit = global.death252DawnResidualDecision({ hp: 10, food: 0, hostileName: 'creeper', hostileDist: 12.8, closingSpeed: 2.5, taskName: 'chestStore', exposureSecs: 27, tod: 23300, prospectiveExit: true, noHitSecs: 900, noHitGeom: 0.85, noHitDaylight: 1 })
assert.ok(Math.abs(creepClosingNoHit.riskAdd - creepNoEvidence.riskAdd) < 0.02, 'closing creeper residual not decayed ' + creepClosingNoHit.riskAdd + ' vs ' + creepNoEvidence.riskAdd)
const skelFresh = global.death252DawnResidualDecision({ hp: 6.5, food: 0, hostileName: 'skeleton', hostileDist: 10.4, closingSpeed: 0, taskName: 'collectFood', exposureSecs: 50, tod: 1000, prospectiveExit: true })
const skelNoHit = global.death252DawnResidualDecision({ hp: 6.5, food: 0, hostileName: 'skeleton', hostileDist: 10.4, closingSpeed: 0, taskName: 'collectFood', exposureSecs: 50, tod: 1000, prospectiveExit: true, noHitSecs: 900, noHitGeom: 0.71, noHitDaylight: 1 })
assert.ok(skelNoHit.riskAdd < skelFresh.riskAdd * 0.6, 'stationary skeleton residual decays ' + skelNoHit.riskAdd + ' vs ' + skelFresh.riskAdd)

// Cliff-prey fallback pricing.
assert.deepStrictEqual(
  (({ relocate, policyDefer }) => ({ relocate, policyDefer }))(audit1355FoodFallbackDecision({ huntEnvDefer: true, progress: false, outdoor: true, secondsToSpawn: 500, exitAction: 'exit' })),
  { relocate: true, policyDefer: true }, 'daylight released exit relocates')
assert.deepStrictEqual(
  (({ relocate, policyDefer }) => ({ relocate, policyDefer }))(audit1355FoodFallbackDecision({ huntEnvDefer: true, progress: false, outdoor: true, secondsToSpawn: 500, exitAction: 'hold' })),
  { relocate: false, policyDefer: true }, 'held exit defers as policy, not failure')
assert.strictEqual(audit1355FoodFallbackDecision({ huntEnvDefer: true, progress: false, outdoor: true, secondsToSpawn: 30, exitAction: 'exit' }).relocate, false, 'dusk does not relocate')
assert.strictEqual(audit1355FoodFallbackDecision({ huntEnvDefer: false, progress: false, outdoor: true, secondsToSpawn: 500, exitAction: 'exit' }).policyDefer, false, 'ordinary no-source keeps audit0555 failure accounting')
assert.strictEqual(audit1355FoodFallbackDecision({ huntEnvDefer: true, progress: true, outdoor: true, secondsToSpawn: 500, exitAction: 'exit' }).policyDefer, false, 'progress is not deferred')
console.log('test-audit1355-no-hit-residual-decay PASS replay risk', replay.risk, 'benefit', replay.benefit, 'noHit', replay.noHitSecs, 'waitCost', replay.waitCost1355)
