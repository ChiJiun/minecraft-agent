// AUDIT1855_HOLD_COST_V1 (2026-12-24 18:55 Taipei): hp5/food6 empty pack
// sealed ~a full day-night at (-22.3,67,789.5), skeleton ~21 blocks
// stationary (shade/cave, never leaves/burns), DEATH107 hold risk
// 0.261-0.55 > benefit ~0.123 forever, sealedSecs 859, zero income.
// Exit conditions unreachable: regen needs hunger>=18 (mechanism) with
// no carried food, and the hostile gives no leaving evidence. Hold cost
// (sealed duration x regen shortfall x daylight x stationary evidence x
// distance beyond weapon range) now prices into exit benefit.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1855_HOLD_COST_V1'), 'marker')
assert.ok(src.includes('sealedSecs: +_sealedSecs1855'), 'Now wires sealedSecs')
assert.ok(src.includes('carriedSatiety: _carriedSatiety1855'), 'Now wires carriedSatiety')
assert.ok(src.includes('secondsToSpawn: _secsToSpawn1855'), 'Now wires daylight')
const seg = src.slice(src.indexOf('function death237RangedExposureDecision'), src.indexOf('function death237RangedExposureNow')) +
  src.slice(src.indexOf('function hostileObservationInfo'), src.indexOf('function threatScoreDecision')) +
  src.slice(src.indexOf('function shelterExitDecision'), src.indexOf('function nightTaskAllowed'))
const { shelterExitDecision } = new Function(seg + ';return {shelterExitDecision}')()
// This window replay: hp5 food6 empty, skeleton 21.3 stationary, daylight
// (tod3161 -> ~501s to spawn), sealed 859s. Logged risk 0.261 benefit
// 0.123 with pack pressure; hostileCount 3 / los true approximates log.
const base = { hp: 5, food: 6, cooked: 0, carriedFood: 0, carriedSatiety: 0, hostileName: 'skeleton', hostileDist: 21.3, hostileCount: 3, enclosed: true, armor: 0, shield: false, los: true, closingSpeed: 0, stillSecs: 600, recentDamageMs: null, secondsToSpawn: 501 }
const fresh = shelterExitDecision({ ...base, sealedSecs: 0 })
assert.strictEqual(fresh.action, 'hold', 'fresh seal still holds (no instant exit) ' + JSON.stringify(fresh))
const replay = shelterExitDecision({ ...base, sealedSecs: 859 })
assert.strictEqual(replay.action, 'exit', 'long fruitless hold exits away from distant stationary skeleton ' + JSON.stringify(replay))
assert.ok(replay.holdCost > 0.2, 'hold cost material ' + replay.holdCost)
assert.ok(replay.benefit > replay.risk, 'benefit beats risk ' + JSON.stringify(replay))
// Stillness-tracker reset does not revive the deadlock: a long sealed
// hold with no fresh damage is itself no-harm evidence.
assert.strictEqual(shelterExitDecision({ ...base, stillSecs: 0, sealedSecs: 859 }).action, 'exit', 'tracker-reset long seal still exits')
// Hold cost grows continuously with sealed duration (no step threshold).
const costs = [0, 60, 240, 600, 859].map(sealedSecs => shelterExitDecision({ ...base, sealedSecs }).holdCost)
for (let i = 1; i < costs.length; i++) assert.ok(costs[i] > costs[i - 1], 'holdCost monotonic in sealedSecs ' + costs)
// Contrast: close skeleton (inside arrow range) still holds however long.
assert.strictEqual(shelterExitDecision({ ...base, hostileDist: 8, sealedSecs: 3600 }).action, 'hold', 'skeleton 8 holds')
assert.strictEqual(shelterExitDecision({ ...base, hostileDist: 13, sealedSecs: 3600 }).action, 'hold', 'skeleton 13 inside range holds')
// Contrast: closing hostile / fresh damage restores hold.
assert.strictEqual(shelterExitDecision({ ...base, closingSpeed: 2, stillSecs: 0, sealedSecs: 859 }).action, 'hold', 'closing skeleton holds')
assert.strictEqual(shelterExitDecision({ ...base, recentDamageMs: 500, sealedSecs: 859 }).action, 'hold', 'fresh damage holds')
// Contrast: night spawn darkness -> holding is cheap, still holds.
assert.strictEqual(shelterExitDecision({ ...base, nightSpawn: true, secondsToSpawn: 0, sealedSecs: 859 }).action, 'hold', 'night holds')
// Contrast: carried food that can restore regen (food6+16>=18) -> hold
// is productive, hold cost suppressed.
const fed = shelterExitDecision({ ...base, cooked: 2, carriedFood: 2, carriedSatiety: 16, sealedSecs: 859 })
assert.strictEqual(fed.holdCost, 0, 'regen-feasible hold cost zero ' + JSON.stringify(fed))
assert.strictEqual(fed.action, 'hold', 'can eat and regen inside -> hold ' + JSON.stringify(fed))
// Partial food: hold cost between empty and regen-feasible.
const partial = shelterExitDecision({ ...base, cooked: 1, carriedFood: 1, carriedSatiety: 6, sealedSecs: 859 })
assert.ok(partial.holdCost > 0 && partial.holdCost < replay.holdCost, 'partial food partial hold cost ' + partial.holdCost)
// Death107/108 replays unchanged (no sealed duration supplied).
assert.strictEqual(shelterExitDecision({ hp: 1.08, food: 0, cooked: 0, hostileName: 'zombie', hostileDist: 12.6, enclosed: true, stillSecs: 0, los: true, closingSpeed: 2 }).action, 'hold', 'death107 hold')
assert.strictEqual(shelterExitDecision({ hp: 0.97, food: 0, cooked: 0, hostileName: 'skeleton', hostileDist: 15, enclosed: true, stillSecs: 0, los: true, closingSpeed: 1 }).action, 'hold', 'death108 hold')
console.log('test-audit1855-hold-cost PASS', JSON.stringify({ fresh, replay, costs }))
