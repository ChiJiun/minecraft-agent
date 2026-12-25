// DEATH260_PACK_EXIT_PRICING_V1 (death #260, 2026-12-26 02:34 Taipei):
// hp6.6/food12/no armor/no carried food held sealed cover; nearest
// hostile was a long-observed neutral enderman at 10.8 blocks while
// skeletons sat at ~11-12 blocks inside bow range. Exit pricing used
// only the nearest hostile, so the enderman's neutral-discounted risk
// released the exit and a skeleton shot hp6.6 -> 4.1 -> 1.1 -> death
// during the emergency-hole seal. Fix: price every nearby hostile with
// its own neutral/LOS/closing evidence; the largest risk-minus-benefit
// margin owns the exit decision.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH260_PACK_EXIT_PRICING_V1'), 'marker')
assert.ok(src.includes('death260PackExitDecision(_priced260)'), 'shelterExitDecisionNow pack-prices hostiles')
assert.ok(src.includes('hs.slice(0, 8).map'), 'each nearby hostile is priced, not only hs[0]')
const seg = src.slice(src.indexOf('function death237RangedExposureDecision'), src.indexOf('function death237RangedExposureNow')) +
  src.slice(src.indexOf('function endermanNeutralDecision'), src.indexOf('function gazeAlignmentNow')) +
  src.slice(src.indexOf('function hostileObservationInfo'), src.indexOf('function threatScoreDecision')) +
  src.slice(src.indexOf('function shelterExitDecision'), src.indexOf('function nightTaskAllowed'))
const { endermanNeutralDecision, shelterExitDecision, death260PackExitDecision } = new Function(seg + ';return {endermanNeutralDecision, shelterExitDecision, death260PackExitDecision}')()
// Death260 replay: sealed dawn hold, collectFood exit candidate.
const base = { hp: 6.57, food: 12, cooked: 0, hostileCount: 3, enclosed: true, armor: 0, shield: false, carriedFood: 0, los: false, closingSpeed: 0, stillSecs: 120, taskName: 'collectFood', exposureSecs: 20, tod: 1000 }
const neu = endermanNeutralDecision({ hostileDist: 10.8, stillSecs: 120, hostileClosingSpeed: 0, recentDamageMs: null, gazeAlignment: 0 })
const enderman = { ...shelterExitDecision({ ...base, hostileName: 'enderman', hostileDist: 10.8, neutralFactor: neu.factor }), hostileName: 'enderman' }
const skeleton = { ...shelterExitDecision({ ...base, hostileName: 'skeleton', hostileDist: 11.8, neutralFactor: 1 }), hostileName: 'skeleton' }
assert.strictEqual(enderman.action, 'exit', 'nearest neutral enderman alone releases (the old fatal pricing) ' + JSON.stringify(enderman))
assert.strictEqual(skeleton.action, 'hold', 'skeleton in bow range holds the same exit ' + JSON.stringify(skeleton))
const chosen = death260PackExitDecision([enderman, skeleton])
assert.strictEqual(chosen.hostileName, 'skeleton', 'pack pricing is owned by the skeleton, not the nearest enderman')
assert.strictEqual(chosen.action, 'hold', 'death260 replay holds sealed cover')
// A lone neutral enderman still releases daylight work (AUDIT1755 preserved).
assert.strictEqual(death260PackExitDecision([enderman]).action, 'exit', 'lone neutral enderman still exits')
// Order does not matter; margin, not distance, decides.
assert.strictEqual(death260PackExitDecision([skeleton, enderman]).hostileName, 'skeleton', 'order-independent margin choice')
// Far harmless pack members do not manufacture a hold.
const farZombie = { ...shelterExitDecision({ ...base, hp: 20, food: 20, hostileName: 'zombie', hostileDist: 30, neutralFactor: 1 }), hostileName: 'zombie' }
assert.strictEqual(death260PackExitDecision([{ ...enderman, hp: 20 }, farZombie]).action, 'exit', 'far zombie does not block a healthy exit')
assert.strictEqual(death260PackExitDecision([]), null, 'empty pack prices to null')
console.log('test-death260-pack-exit-pricing PASS', JSON.stringify({ endermanRisk: enderman.risk, endermanBenefit: enderman.benefit, skeletonRisk: skeleton.risk, skeletonBenefit: skeleton.benefit }))
