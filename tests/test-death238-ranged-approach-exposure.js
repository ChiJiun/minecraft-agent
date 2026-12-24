// DEATH238_RANGED_APPROACH_EXPOSURE_V1 replay: 2026-12-24 14:38 Taipei,
// hp20/food5 (no sprint), armor1, iron sword+shield, no carried food.
// combatDecision approachFight 2.201 (win0.89) vs barrierFlee 1.13 at
// pillager@11.6; measured closing 11.6->5.4 in ~7.1s, decision flipped
// to barrierFlee, retreat fell in water; escapeWater DEATH135 priced
// pillager@5.2 closing=0 rangedThreat=0.044 -> dig, fightCover raised
// shield 600ms twice, hp20->0 in ~27s, pillar only at hp0.16.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH238_RANGED_APPROACH_EXPOSURE_V1'), 'marker')
assert.ok(src.includes('waterRisk: (() =>'), 'snapshot carries water/shore terrain')
assert.ok(src.includes('hostileName: h.name, los:'), 'waterHostile caller passes ranged identity/LOS')
function slice (a, b) { const i = src.indexOf(a); const j = src.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return src.slice(i, j) }
let code = ''
code += slice('const MOB_STATS =', 'function surroundScore')
code += slice('function surroundScore', '// AUDIT1725_COMBAT_STALE')
code += slice('function hostileObservationInfo', '// AUDIT0925')
code += slice('function threatScoreDecision', 'function hostilesWithin')
code += slice('function waterContactReflexDecision', 'function requestReflex')
code += slice('function waterHostileDecision', '// DEATH177 along-shore')
code += slice('function waterEscapeHostileDecision', '// DEATH232_SHORE_SLOW_STAGE')
const { combatDecision, death238RangedApproachDecision, waterContactReflexDecision, waterHostileDecision, waterEscapeHostileDecision } =
  new Function(code + '; return { combatDecision, death238RangedApproachDecision, waterContactReflexDecision, waterHostileDecision, waterEscapeHostileDecision }')()

// Approach replay flips away from approachFight (barrier/cover wins).
const replay = { hp: 20, food: 5, armor: 1, shield: true, weapon: true, weaponName: 'iron_sword', weaponDps: 6, cooked: 0, nightExposed: false, enclosed: false, scaffold: 21, fleeNoProgress: 0, statusCombatDelta: 0, statusHpDrainPerSec: 0, waterRisk: 0.3,
  hostiles: [{ name: 'pillager', d: 11.6, dy: 0, dx: 8, dz: 8, los: true, closingSpeed: 0, hostileClosingSpeed: 0, stillSecs: 19, recentDamageMs: 3266344 }] }
const r = combatDecision(replay)
assert.notStrictEqual(r.action, 'approachFight', JSON.stringify(r.utilities))
assert.ok(r.utilities.barrierFlee > r.utilities.approachFight, JSON.stringify(r.utilities))
assert.ok(r.rangedApproach.cost > 2 && r.rangedApproach.approachSecs > 4, JSON.stringify(r.rangedApproach))
// Fed, armored, fed-food short approach still worth it (nothing banned).
const fed = { ...replay, food: 20, armor: 4, cooked: 4, waterRisk: 0,
  hostiles: [{ name: 'pillager', d: 8, dy: 0, dx: 6, dz: 5, los: true, closingSpeed: 0, hostileClosingSpeed: 0, stillSecs: 2, recentDamageMs: null }] }
assert.strictEqual(combatDecision(fed).action, 'approachFight', JSON.stringify(combatDecision(fed).utilities))
// Continuous pricing: hunger, water/shore, distance, no-LOS each move cost.
const base = death238RangedApproachDecision({ hp: 20, food: 20, armor: 1, shield: true, cooked: 1 }, { name: 'pillager', d: 11.6, los: true })
const hungry = death238RangedApproachDecision({ hp: 20, food: 5, armor: 1, shield: true, cooked: 0 }, { name: 'pillager', d: 11.6, los: true })
const shore = death238RangedApproachDecision({ hp: 20, food: 5, armor: 1, shield: true, cooked: 0, waterRisk: 0.8 }, { name: 'pillager', d: 11.6, los: true })
const noLos = death238RangedApproachDecision({ hp: 20, food: 5, armor: 1, shield: true, cooked: 0 }, { name: 'pillager', d: 11.6, los: false })
assert.ok(hungry.cost > base.cost * 2 && shore.cost > hungry.cost && noLos.cost < hungry.cost * 0.4, JSON.stringify({ base, hungry, shore, noLos }))
assert.strictEqual(death238RangedApproachDecision({ hp: 20, food: 5 }, { name: 'zombie', d: 11.6, los: true }).cost, 0)

// escapeWater replay: pillager@5.2 closing=0 obs19 no fresh damage yet
// must not dig in the firing line (was rangedThreat 0.044 -> dig).
const w = waterEscapeHostileDecision({ hostileName: 'pillager', hostileDist: 5.2, closingSpeed: 0, recentDamageMs: 3266344, hp: 20, oxygen: 20, obsSecs: 19, los: true, enclosed: false })
assert.strictEqual(w.action, 'hostileEscape', w.reason)
// After a landed arrow, closing=0 cannot discount it back to dig.
const wHit = waterEscapeHostileDecision({ hostileName: 'pillager', hostileDist: 5.9, closingSpeed: 0, recentDamageMs: 500, hp: 11.6, oxygen: 20, obsSecs: 1, los: true, enclosed: false })
assert.strictEqual(wHit.action, 'hostileEscape', wHit.reason)
// AUDIT2125 pocket preserved: enclosed long-observed skeleton digs;
// open-geometry long no-fire also digs; no-LOS far ranged digs.
assert.strictEqual(waterEscapeHostileDecision({ hostileName: 'skeleton', hostileDist: 4.2, closingSpeed: 0, recentDamageMs: null, hp: 10, oxygen: 20, obsSecs: 3600, los: true, enclosed: true }).action, 'dig')
assert.strictEqual(waterEscapeHostileDecision({ hostileName: 'skeleton', hostileDist: 4.2, closingSpeed: 0, recentDamageMs: null, hp: 10, oxygen: 20, obsSecs: 600, los: true, enclosed: false }).action, 'dig')
assert.strictEqual(waterEscapeHostileDecision({ hostileName: 'skeleton', hostileDist: 16, closingSpeed: 1, recentDamageMs: null, hp: 20, oxygen: 20, obsSecs: 0, los: false, enclosed: true }).action, 'dig')

// fightCover: ranged beyond swing reach -> continue escape; melee
// contact and point-blank ranged still fight/cover.
const cover = waterContactReflexDecision({ hostileName: 'pillager', hostileDist: 5.4, recentDamageMs: 0, closingSpeed: 0, hp: 14.5, oxygen: 20, eyeWater: false, weapon: true, shield: true, trappedSecs: 5, hostileCount: 1 })
assert.strictEqual(cover.action, 'escape', cover.reason)
const melee = waterContactReflexDecision({ hostileName: 'drowned', hostileDist: 2.5, recentDamageMs: 0, closingSpeed: 1, hp: 14.5, oxygen: 20, eyeWater: false, weapon: true, shield: true, trappedSecs: 5, hostileCount: 1 })
assert.strictEqual(melee.action, 'fightCover', melee.reason)

// waterHostile: under ranged fire with blocks, pillar/cover beats
// re-swimming the exposed lip; melee case unchanged in ordering.
const wh = waterHostileDecision({ hostileName: 'pillager', los: true, hostileDist: 6, oxygen: 20, hp: 11.6, hpLoss: 8.4, lastProgress: 0.3, grounded: false, hasBlocks: true, ceilingSolid: false, eyeWater: true, weapon: true, shield: true, hostileCount: 1, damageFresh: 1, trappedSecs: 15 })
assert.strictEqual(wh.action, 'pillar', wh.reason + JSON.stringify(wh.scores))
assert.ok(wh.rangedExposure > 0.9, JSON.stringify(wh))
const whMelee = waterHostileDecision({ hostileName: 'drowned', los: true, hostileDist: 6, oxygen: 20, hp: 11.6, hpLoss: 8.4, lastProgress: 0.3, grounded: false, hasBlocks: true, ceilingSolid: false, eyeWater: true, weapon: true, shield: true, hostileCount: 1, damageFresh: 1, trappedSecs: 15 })
assert.strictEqual(whMelee.rangedExposure, 0)
console.log('test-death238-ranged-approach-exposure PASS', JSON.stringify({ action: r.action, utilities: r.utilities, rangedApproach: r.rangedApproach, water: w.reason, cover: cover.action, wh: wh.action }))
