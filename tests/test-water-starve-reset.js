// WATER_STARVE_RESET_V1 (2026-12-16 user: no hunger, cannot swim ashore?
// Store supplies in a chest and wait for respawn? Let the agent decide.)
// Game fact: hunger 0 still swims normally (~2.2 b/s); only sprint-swim
// (~3.92 b/s, hunger>6) is lost, and hunger=0 starves 1HP/4s. Near shore
// swimming must win; far shore + no progress + low hp may make
// pillar-up + chest-store + reset win; valuables that cannot be stored
// must never trigger a suicidal reset; drowning/enclosed cannot store.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
const seg = src.slice(src.indexOf('const HUNGER_MECHANICS'), src.indexOf('function vitalsDecision'))
const seg2 = src.slice(src.indexOf('function strategyDeathDecision'), src.indexOf('// AUDIT0555_STORE_TRAP_V1 純函式:存箱前'))
const { waterStarveResetDecision, strategyDeathDecision } =
  new Function(seg + '\n' + seg2 + ';return {waterStarveResetDecision, strategyDeathDecision}')()

const base = { oxygen: 20, hostileDist: 999, value: 30, canPlaceChest: true, chestDist: 100, pillarBlocks: 32, retrieveDist: 60 }

// hunger 0 still swims: near shore, hp enough -> swim, no reset
let d = waterStarveResetDecision({ ...base, hp: 10, food: 0, shoreDist: 12, noProgressRounds: 0 })
assert.strictEqual(d.canSprintSwim, false)
assert.strictEqual(d.swimSpeed, 2.2, 'normal swim speed at hunger 0')
assert.strictEqual(d.action, 'swim_shore', 'near shore swim wins: ' + d.reason)
assert.ok(d.etaSec < 8 && d.starveDmg < 2, 'eta/starve small: ' + d.reason)

// far shore, no progress, low hp, can place chest -> store + reset wins
d = waterStarveResetDecision({ ...base, hp: 4, food: 0, shoreDist: 90, noProgressRounds: 3 })
assert.strictEqual(d.action, 'store_reset', 'far/no-progress/low-hp store+reset: ' + d.reason)
assert.strictEqual(d.lethalSwim, true)

// no shore in scan + repeated no progress -> store + reset can win
d = waterStarveResetDecision({ ...base, hp: 6, food: 0, shoreDist: null, noProgressRounds: 2 })
assert.strictEqual(d.action, 'store_reset', 'no shore + no progress: ' + d.reason)

// healthy + fed: sprint-swim available, never reset
d = waterStarveResetDecision({ ...base, hp: 18, food: 10, shoreDist: 60, noProgressRounds: 0 })
assert.strictEqual(d.canSprintSwim, true)
assert.notStrictEqual(d.action, 'store_reset', 'fed/healthy no reset: ' + d.reason)

// valuables cannot be stored (no chest craft, far chest) -> no suicidal reset
d = waterStarveResetDecision({ ...base, hp: 4, food: 0, shoreDist: 90, noProgressRounds: 3, canPlaceChest: false, chestDist: 999 })
assert.strictEqual(d.storeFeasible, false)
assert.notStrictEqual(d.action, 'store_reset', 'cannot store valuables: ' + d.reason)

// drowning / enclosed ceiling: cannot store, escape strategies first
d = waterStarveResetDecision({ ...base, hp: 4, food: 0, shoreDist: 90, noProgressRounds: 3, oxygen: 3, ceilingSolid: true })
assert.strictEqual(d.storeFeasible, false)
assert.notStrictEqual(d.action, 'store_reset', 'drowning enclosed no store: ' + d.reason)

// low value + far shore: nothing worth storing, reset is allowed to win
d = waterStarveResetDecision({ ...base, hp: 3, food: 0, shoreDist: 90, noProgressRounds: 2, value: 2, canPlaceChest: false, chestDist: 999 })
assert.strictEqual(d.action, 'store_reset', 'low value far shore: ' + d.reason)

// boat nearby makes swimming/escape win over reset at moderate distance
d = waterStarveResetDecision({ ...base, hp: 8, food: 0, shoreDist: 40, noProgressRounds: 0, hasBoat: true })
assert.notStrictEqual(d.action, 'store_reset', 'boat wins: ' + d.reason)

// strategyDeathDecision: water store_reset eligible even with chest food far away
const snap = { hp: 4, food: 0, cooked: 0, chestCooked: 7, rawEdible: 0, nearQuickFood: false, chestKnown: true, chestDist: 111, hostileNear: false, inWater: true, trapped: false, lowValue: false }
assert.strictEqual(strategyDeathDecision(snap).eligible, false, 'chest food far alone does not reset')
const wd = waterStarveResetDecision({ ...base, hp: 4, food: 0, shoreDist: 90, noProgressRounds: 3 })
assert.strictEqual(strategyDeathDecision({ ...snap, waterDecision: wd }).eligible, true, 'water decision makes eligible')

// wiring: escapeWater evaluates decision, pillars to dry platform, stores first
for (const k of ['WATER_STARVE_RESET_V1', '[water starve decision]', 'waterStarveResetDecision({', 'strategyDeathReset({ waterDecision: _wd })',
  'water-starve-reset', 'hunger 0 still swims normally']) assert.ok(src.includes(k), k)
const esc = src.slice(src.indexOf('async function escapeWater'), src.indexOf('async function scanSurroundings'))
assert.ok(esc.indexOf('[water starve decision]') > esc.indexOf('noProgressRounds++'), 'decision after progress measured')
assert.ok(esc.includes('tryPillarEscape()') && esc.includes('pillarUpSelf()'), 'dry platform before storing')
console.log('test-water-starve-reset PASS')
