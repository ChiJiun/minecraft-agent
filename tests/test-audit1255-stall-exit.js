// AUDIT1255_STALL_EXIT_EVIDENCE_V1 (audit 2026-12-25 12:55 Taipei):
// hp20/food20 daytime, stone tools + cobblestone x133, one dirt-pocket
// cell (-132.7,112,815.3) for 30+ min, cover 0.625 enclosed=false, no
// damage all window; flee moved 0.4, digIn seal placed 0 and relocated
// to the same unreachable soft-dirt columns at full price, goto
// false-success move 0, watch policy-deferred, field tasks deferred
// risk 0.378 > benefit 0.014 beside a creeper 5.5 closing 0. Shared
// zero-progress evidence now prices dig/pillar exit + field benefit
// and discounts relocate/watch; DEATH252 vitals/closing/fresh-damage
// and night collapse it back to hold pricing.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1255_STALL_EXIT_EVIDENCE_V1'), 'marker present')
assert.ok(src.includes('stallDigExitNow'), 'dig-exit executor wired')
assert.ok(src.includes("stall1255Note('relocate'"), 'relocate evidence recorded')
assert.ok(src.includes("stall1255Note('flee'"), 'flee evidence recorded')
assert.ok(!src.includes('// DEATH251 scaffold:'), 'snapshot scaffold not comment-swallowed')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const audit1255StallExitDecision = extract('audit1255StallExitDecision')
global.audit1255StallExitDecision = audit1255StallExitDecision
global.hostileObservationInfo = extract('hostileObservationInfo')
global.death237RangedExposureDecision = extract('death237RangedExposureDecision')
global.death252DawnResidualDecision = extract('death252DawnResidualDecision')
global.shelterSealDecision = extract('shelterSealDecision')
const shelterExitDecision = extract('shelterExitDecision')
const sealAttemptOutcomeDecision = extract('sealAttemptOutcomeDecision')

const replay = { zeroProgress: 14, stallSecs: 1800, displacement: 0.4, hp: 20, food: 20, tod: 4500, hostileName: 'creeper', closingSpeed: 0, stillSecs: 900, recentDamageMs: null, coverValue: 0.625, enclosed: false, softDigSecs: 1.5, scaffold: 133 }
const stall = audit1255StallExitDecision(replay)
assert.ok(stall.commit && stall.exitScore > 0.34, 'daytime full-vitals stall commits dig exit ' + JSON.stringify(stall))
assert.ok(stall.relocatePenalty > 1.5 && stall.fieldBenefitAdd > 0.3 && stall.riskFactor < 0.6, 'relocate discounted, field benefit priced ' + JSON.stringify(stall))

// Field defer replay: placeTorch beside stationary creeper 5.5.
const exitReplay = shelterExitDecision({ hp: 20, food: 20, cooked: 3, hostileName: 'creeper', hostileDist: 5.5, hostileCount: 1, enclosed: false, armor: 0, shield: false, weapon: true, los: true, stillSecs: 900, closingSpeed: 0, taskName: 'placeTorch', exposureSecs: 21, tod: 4500, coverValue: 0.625, zeroProgress: 14, stallSecs: 1800, displacement: 0.4, softDigSecs: 1.5, scaffold: 133 })
assert.strictEqual(exitReplay.action, 'exit', 'stalled healthy bot accepts priced field exposure ' + JSON.stringify(exitReplay))
// Without stall evidence the same geometry still holds (no free exit).
const exitNoStall = shelterExitDecision({ hp: 20, food: 20, cooked: 3, hostileName: 'creeper', hostileDist: 5.5, hostileCount: 1, enclosed: false, armor: 0, shield: false, weapon: true, los: true, stillSecs: 900, closingSpeed: 0, taskName: 'placeTorch', exposureSecs: 21, tod: 4500, coverValue: 0.625 })
assert.strictEqual(exitNoStall.action, 'hold', 'no stall evidence keeps prior hold pricing ' + JSON.stringify(exitNoStall))

// Seal outcome replay: digExit beats proven-unreachable relocate.
const seal = sealAttemptOutcomeDecision({ faces: 2, roof: true, enclosed: false, placed: 0, moved: 0, noRefCells: 2, openCells: 3, blocks: 133, hostileDist: 5.5, candidateDist: 6.4, ...replay })
assert.strictEqual(seal.action, 'digExit', 'dig-exit wins seal pricing ' + JSON.stringify(seal.scores))
const sealNoStall = sealAttemptOutcomeDecision({ faces: 2, roof: true, enclosed: false, placed: 0, moved: 0, noRefCells: 2, openCells: 3, blocks: 133, hostileDist: 5.5, candidateDist: 6.4 })
assert.strictEqual(sealNoStall.action, 'relocate', 'fresh seal attempt still relocates ' + JSON.stringify(sealNoStall.scores))

// Counter-cases: DEATH252 dawn vitals/closing, fresh damage, night,
// low hp/food, and hard adjacent rock must not commit or release.
const d252 = audit1255StallExitDecision({ ...replay, hp: 10, food: 0, tod: 23300, closingSpeed: 1.5, stillSecs: 0 })
assert.ok(!d252.commit && d252.fieldBenefitAdd < 0.02 && d252.riskFactor > 0.95, 'DEATH252 state collapses stall exit ' + JSON.stringify(d252))
const d252Exit = shelterExitDecision({ hp: 10, food: 0, cooked: 0, hostileName: 'creeper', hostileDist: 15.1, hostileCount: 1, enclosed: false, armor: 0, shield: false, weapon: true, los: true, stillSecs: 0, closingSpeed: 1.5, taskName: 'chestStore', exposureSecs: 27, tod: 23300, chestCooked: 0, zeroProgress: 14, stallSecs: 1800, softDigSecs: 1.5, scaffold: 10 })
assert.strictEqual(d252Exit.action, 'hold', 'DEATH252 chestStore climb still defers with stall evidence ' + JSON.stringify(d252Exit))
const fresh = audit1255StallExitDecision({ ...replay, closingSpeed: 2.5, stillSecs: 0, recentDamageMs: 1000 })
assert.ok(!fresh.commit && fresh.riskFactor > 0.95, 'fresh damage + closing collapses ' + JSON.stringify(fresh))
const dawn0 = audit1255StallExitDecision({ ...replay, tod: 0 })
assert.ok(dawn0.daylight > 0.5 && dawn0.daylight < 1, 'daylight continuous across tod wrap ' + JSON.stringify(dawn0))
const night = audit1255StallExitDecision({ ...replay, tod: 18000 })
assert.ok(!night.commit, 'night sealing hold not dug out ' + JSON.stringify(night))
const lowVitals = audit1255StallExitDecision({ ...replay, hp: 5, food: 2 })
assert.ok(!lowVitals.commit && lowVitals.fieldBenefitAdd < stall.fieldBenefitAdd * 0.2, 'low hp/food collapses ' + JSON.stringify(lowVitals))
const hardRock = audit1255StallExitDecision({ ...replay, softDigSecs: 30, scaffold: 0 })
assert.ok(hardRock.exitScore < stall.exitScore * 0.3, 'hard rock / no scaffold prices dig exit down ' + JSON.stringify(hardRock))
// Evidence compounds and displacement retires it.
const early = audit1255StallExitDecision({ ...replay, zeroProgress: 1, stallSecs: 60 })
assert.ok(early.exitScore < stall.exitScore && !early.commit, 'early stall does not commit ' + JSON.stringify(early))
const moved = audit1255StallExitDecision({ ...replay, displacement: 6 })
assert.ok(!moved.commit && moved.evidence < 0.2, 'real displacement retires evidence ' + JSON.stringify(moved))
console.log('test-audit1255-stall-exit PASS', JSON.stringify({ stall, exitReplay: exitReplay.action, seal: seal.action, d252Exit: d252Exit.action }))
