// DEATH237_RANGED_LOS_EXPOSURE_V1 replay: 2026-12-24 07:02 Taipei,
// hp10/food6 no armor no carried food. Sealed wait held pillager@9.0,
// planner sealShelter daytime-skipped, gatherWood dispatched unsealed,
// combat interrupt pillager@7.8 pressure 3.134 but AUDIT1255 cooling
// urgency 0.122 (closing 0) so flee never preempted; exposed dig-path/
// explore loops, fell into water, escapeWater shore in the firing
// line, pillager shot hp10 -> 0 at (-8.7,62.8,799.3).
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH237_RANGED_LOS_EXPOSURE_V1'), 'marker')
assert.ok(src.includes('rangedExposureUrgency'), 'cooling consumes exposure')
assert.ok(src.includes('_rangedExposure237'), 'shore candidates priced')
const a = src.indexOf('function death237RangedExposureDecision'); const b = src.indexOf('// AUDIT1055_STALE_COMBAT_REFLEX_V1', a)
assert.ok(a > 0 && b > a); eval(src.slice(a, b))
const c = src.indexOf('function coolingExemptEvidenceDecision'); const d = src.indexOf('function coolingExemptEvidenceNow', c)
assert.ok(c > 0 && d > c); eval(src.slice(c, d))
const e = src.indexOf('function hostileObservationInfo'); const f = src.indexOf('// AUDIT0925_OBSERVED_NEUTRAL_V1', e)
assert.ok(e > 0 && f > e); eval(src.slice(e, f))
const g = src.indexOf('function shelterExitDecision ('); const h = src.indexOf('function shelterExitDecisionNow', g)
assert.ok(g > 0 && h > g); eval(src.slice(g, h))

// Replay moment: pillager@7.8, LOS open, closing 0, ~45s observed
// sealed/no-fire, hp10/food6, no armor/shield/carried food.
const replay = death237RangedExposureDecision({ hostileName: 'pillager', hostileDist: 7.8, los: true, enclosed: false, stillSecs: 45, hostileClosingSpeed: 0, recentDamageMs: null, hp: 10, food: 6, armor: 0, shield: false, carriedFood: 0 })
assert.ok(replay.risk > 0.7 && replay.urgency > 0.5, JSON.stringify(replay))
// Cooling-exempt now urgent despite closing 0 (was 0.122, flee held).
const cool = coolingExemptEvidenceDecision('fleeOrFight', { nearestDist: 7.8, closingSpeed: 0, recentDamageMs: null, rangedExposureUrgency: replay.urgency })
assert.strictEqual(cool.urgent, true, JSON.stringify(cool))
// AUDIT1255 sealed holder unchanged: pillager@6.8 enclosed, no LOS,
// cover 0.563, >1h no damage, hp13 -> low urgency, cooling still defers.
const sealed = death237RangedExposureDecision({ hostileName: 'pillager', hostileDist: 6.8, los: false, enclosed: true, coverValue: 0.563, stillSecs: 3600, hostileClosingSpeed: 0, recentDamageMs: null, hp: 13, food: 12, armor: 0, carriedFood: 0 })
assert.ok(sealed.urgency < 0.2, JSON.stringify(sealed))
assert.strictEqual(coolingExemptEvidenceDecision('fleeOrFight', { nearestDist: 6.8, closingSpeed: 0, recentDamageMs: null, rangedExposureUrgency: sealed.urgency }).urgent, false)
// Shelter exit replay: sealed, pillager@9, hp10/food6 -> hold (exit
// opens the firing line); AUDIT1255 long-observed holder still exits.
const exitReplay = shelterExitDecision({ hp: 10, food: 6, cooked: 0, hostileName: 'pillager', hostileDist: 9, hostileCount: 1, enclosed: true, armor: 0, shield: false, los: false, closingSpeed: 0, stillSecs: 45, recentDamageMs: null, coverValue: 0.5, carriedFood: 0 })
assert.strictEqual(exitReplay.action, 'hold', JSON.stringify(exitReplay))
const exitCalm = shelterExitDecision({ hp: 13, food: 12, cooked: 0, hostileName: 'pillager', hostileDist: 6.8, hostileCount: 1, enclosed: true, armor: 0, shield: false, los: false, closingSpeed: 0, stillSecs: 3600, recentDamageMs: null, coverValue: 0.563, carriedFood: 0 })
assert.strictEqual(exitCalm.action, 'exit', JSON.stringify(exitCalm))
// Continuous pricing: armor+shield+carried food and long open-LOS
// no-fire observation each lower risk; fresh damage raises it; a
// water route raises it; far-edge calm ranged stays watch info.
const geared = death237RangedExposureDecision({ hostileName: 'pillager', hostileDist: 7.8, los: true, stillSecs: 45, hostileClosingSpeed: 0, hp: 10, food: 6, armor: 4, shield: true, carriedFood: 4 })
assert.ok(geared.risk < replay.risk * 0.45, JSON.stringify(geared))
const longNoFire = death237RangedExposureDecision({ hostileName: 'skeleton', hostileDist: 12, los: true, stillSecs: 600, hostileClosingSpeed: 0, hp: 20, food: 20, armor: 0, carriedFood: 2 })
assert.ok(longNoFire.urgency < 0.3, JSON.stringify(longNoFire))
const freshHit = death237RangedExposureDecision({ hostileName: 'pillager', hostileDist: 7.8, los: true, stillSecs: 45, hostileClosingSpeed: 0, recentDamageMs: 0, hp: 9, food: 6, armor: 0, carriedFood: 0 })
assert.ok(freshHit.risk > replay.risk, JSON.stringify(freshHit))
const waterRoute = death237RangedExposureDecision({ hostileName: 'pillager', hostileDist: 7.8, los: true, stillSecs: 45, hostileClosingSpeed: 0, hp: 10, food: 6, armor: 0, carriedFood: 0, waterRisk: 1 })
assert.ok(waterRoute.risk > replay.risk * 1.5, JSON.stringify(waterRoute))
// Covered shore landing prices far below exposed landing at same dist.
const coveredShore = death237RangedExposureDecision({ hostileName: 'pillager', hostileDist: 6, los: false, enclosed: false, stillSecs: 45, hostileClosingSpeed: 0, hp: 10, food: 6, armor: 0, carriedFood: 0, waterRisk: 0.3 })
const exposedShore = death237RangedExposureDecision({ hostileName: 'pillager', hostileDist: 6, los: true, enclosed: false, stillSecs: 45, hostileClosingSpeed: 0, hp: 10, food: 6, armor: 0, carriedFood: 0, waterRisk: 0.3 })
assert.ok(coveredShore.risk < exposedShore.risk * 0.4, JSON.stringify({ coveredShore, exposedShore }))
// Melee hostile untouched by ranged pricing.
assert.strictEqual(death237RangedExposureDecision({ hostileName: 'zombie', hostileDist: 3, los: true, hp: 10 }).risk, 0)
console.log('test-death237-ranged-los-exposure PASS', JSON.stringify({ replay, sealed, exitReplay: exitReplay.action, exitCalm: exitCalm.action }))
