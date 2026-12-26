// DEATH261_CLOSING_LOOP_SEAL_DEFICIT_V1 (death #261, 2026-12-26
// 03:35 Taipei): hp16/food4 (cannot sprint), no armor/food, stick x8
// + wooden pickaxe. ~85s of escapeEnclosed/gatherWood/collectFood
// policy deferrals beside an enderman closing 11.9/1.5, 9.4/2.9,
// 7.3/2.5, each tick neutral-discounted (evidence 0.327) to
// watch/no-action. Explore walked to an endpoint 2 blocks from the
// enderman, goto stalled 21s, barrierFlee -0.455 tied digIn -0.457
// but DEATH129 cover-first forced a no-seal-block emergency dig
// (deficit 9, sealSecs 25); DEATH251 priced it out at contact
// 0.6/hp7, the poor escape route re-entered digIn, enderman killed
// hp7 -> 2.5 -> 0. Fix: realized closing + approach memory +
// exposed-defer evidence x vulnerability x seal deficit prices
// watch/flee/barrier/digIn; commitFlee skips cover-first and
// route-poor digIn retries in the executor.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH261_CLOSING_LOOP_SEAL_DEFICIT_V1'), 'marker')
assert.ok(src.includes('loop261.watchPenalty'), 'watch priced')
assert.ok(src.includes('loop261.digInPenalty'), 'no-stock digIn priced')
assert.ok(src.includes('dec.loop261.commitFlee'), 'executor commitFlee wiring')
const seg = src.slice(src.indexOf('function death261ClosingLoopDecision'), src.indexOf('function combatDecision'))
const { death261ClosingLoopDecision } = new Function(seg + ';return {death261ClosingLoopDecision}')()
// Death261 replay at 19:35:40Z: enderman 9.4 closing 2.9, hp16 food4,
// no armor/shield/cooked, wooden pickaxe, zero seal blocks, long defer.
const replay = death261ClosingLoopDecision(
  { hp: 16, food: 4, armor: 0, shield: false, cooked: 0, weaponName: 'wooden_pickaxe', sealBlocks: 0, openCells: 9, exposedDeferSecs: 85, exposedDeferCount: 42, neutralFactor: 0.35 },
  { name: 'enderman', d: 9.4, closingSpeed: 2.9, approachMemory: 1.17, los: true, recentDamageMs: null })
assert.ok(replay.commitFlee, 'replay commits to flee, not watch/digIn loop ' + JSON.stringify(replay))
// Logged utilities that tick: watch 0.45, barrierFlee -1.086, digIn -0.311.
assert.ok(0.45 - replay.watchPenalty < -1.086 + replay.barrierBonus, 'watch no longer beats barrierFlee')
assert.ok(-0.311 + replay.digInBonus - replay.digInPenalty < -1.086 + replay.barrierBonus, 'no-stock digIn no longer ties barrierFlee')
// Contact tick 19:35:42Z: enderman 7.1 closing 2.5, same body.
const contact = death261ClosingLoopDecision(
  { hp: 16, food: 4, armor: 0, shield: false, cooked: 0, weaponName: 'wooden_pickaxe', sealBlocks: 0, openCells: 9, exposedDeferSecs: 87, exposedDeferCount: 42, neutralFactor: 0.35 },
  { name: 'enderman', d: 7.1, closingSpeed: 2.5, approachMemory: 1.4, los: true, recentDamageMs: null })
assert.ok(contact.commitFlee && contact.exposure > replay.exposure, 'contact exposure rises and still commits flee')
// Long-still neutral enderman collapses (AUDIT1955 preserved): no
// closing, no approach memory, no defer loop, fed and healthy.
const calm = death261ClosingLoopDecision(
  { hp: 20, food: 20, armor: 0, shield: false, cooked: 4, weaponName: 'stone_sword', sealBlocks: 0, openCells: 9, exposedDeferSecs: 0, exposedDeferCount: 0, neutralFactor: 0.05 },
  { name: 'enderman', d: 9.4, closingSpeed: 0, approachMemory: 0, los: true, recentDamageMs: null })
assert.ok(!calm.commitFlee && calm.watchPenalty < 0.1, 'still neutral enderman does not force flee ' + JSON.stringify(calm))
// With seal stock covering open cells, digIn is not penalized and
// flee commitment weakens: sealing is a real option again.
const stocked = death261ClosingLoopDecision(
  { hp: 16, food: 4, armor: 0, shield: false, cooked: 0, weaponName: 'wooden_pickaxe', sealBlocks: 12, openCells: 9, exposedDeferSecs: 85, exposedDeferCount: 42, neutralFactor: 0.35 },
  { name: 'enderman', d: 7.1, closingSpeed: 2.5, approachMemory: 1.4, los: true, recentDamageMs: null })
assert.strictEqual(stocked.sealDeficit, 0, 'stock covers open cells')
assert.ok(stocked.digInPenalty === 0 && stocked.digInBonus > contact.digInBonus, 'stocked digIn gains instead of penalty')
// Geared/fed bot at range: exposure discounted, no forced flee.
const geared = death261ClosingLoopDecision(
  { hp: 20, food: 20, armor: 4, shield: true, cooked: 8, weaponName: 'iron_sword', sealBlocks: 0, openCells: 9, exposedDeferSecs: 10, exposedDeferCount: 2, neutralFactor: 1 },
  { name: 'zombie', d: 12, closingSpeed: 1.2, approachMemory: 0, los: true, recentDamageMs: null })
assert.ok(!geared.commitFlee, 'geared fed bot vs distant zombie not forced to flee ' + JSON.stringify(geared))
// Enclosed with no fresh damage collapses (sealed shelter holds).
const sealed = death261ClosingLoopDecision(
  { hp: 16, food: 4, armor: 0, shield: false, cooked: 0, sealBlocks: 0, openCells: 0, exposedDeferSecs: 85, exposedDeferCount: 42, enclosed: true, neutralFactor: 0.35 },
  { name: 'enderman', d: 7.1, closingSpeed: 2.5, approachMemory: 1.4, los: false, recentDamageMs: null })
assert.ok(!sealed.commitFlee, 'sealed shelter does not commit flee')
console.log('test-death261-closing-loop-seal-deficit PASS', JSON.stringify({ replay, contactExposure: contact.exposure, calmWatchPenalty: calm.watchPenalty }))
