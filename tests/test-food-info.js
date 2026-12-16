// FOOD_INFO_V1: no food-stock requirement number. Stock is facts
// (counts, satiety value, endurance) + continuous marginal value.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('FOOD_INFO_V1'))
assert(!src.includes('FOOD_TARGET'), 'no carry/chest food target constant')
assert(!/deficitCarry|deficitScore|reserve\.secure/.test(src), 'no deficit/secure quota fields')
assert(src.includes('food satiety value carried'), 'brief presents stock facts')
assert(src.includes('no stock quota exists'), 'brief says no quota')
const a = src.indexOf('const FOOD_NUTRITION'); const b = src.indexOf('const ANIMALS', a)
assert(a > 0 && b > a); eval(src.slice(a, b).replace('const FOOD_NUTRITION', 'globalThis.FOOD_NUTRITION'))
const c = src.indexOf('function foodValueOfCounts'); const d = src.indexOf('function foodReserve', c)
assert(c > 0 && d > c); eval(src.slice(c, d))
// empty: marginal value highest; grows -> decays, never a cliff/quota
const empty = foodStockDecision({ carryCounts: {}, chestCounts: {}, urgency: 0, freeSlots: 9 })
const some = foodStockDecision({ carryCounts: { cooked_beef: 2 }, chestCounts: { cooked_beef: 4 }, urgency: 0, freeSlots: 9 })
const lots = foodStockDecision({ carryCounts: { cooked_beef: 16 }, chestCounts: { cooked_beef: 32 }, urgency: 0, freeSlots: 9 })
assert(empty.marginalValue > some.marginalValue && some.marginalValue > lots.marginalValue, 'marginal decays continuously')
assert(empty.acquireScore > some.acquireScore && some.acquireScore > lots.acquireScore)
assert(lots.marginalValue > 0, 'value decays toward zero, no hard full point')
// facts: value + endurance from game mechanics
assert.strictEqual(some.carryValue, 41.6); assert.strictEqual(some.chestValue, 83.2)
assert.strictEqual(some.endurance.carrySprintBlocks, Math.round(41.6 * 40))
// raw counts as cooked-potential, separately
const raw = foodStockDecision({ carryCounts: {}, chestCounts: {}, carryRawCounts: { beef: 3 }, urgency: 0 })
assert.strictEqual(raw.carryValue, 0); assert.strictEqual(raw.rawPotentialValue, 62.4)
// urgency raises value; slot pressure raises deposit; chest food retrievable
assert(foodStockDecision({ carryCounts: {}, urgency: 12 }).acquireScore > empty.acquireScore)
assert(foodStockDecision({ carryCounts: { cooked_beef: 10 }, freeSlots: 0 }).depositScore >
       foodStockDecision({ carryCounts: { cooked_beef: 10 }, freeSlots: 20 }).depositScore)
assert(foodStockDecision({ carryCounts: {}, chestCounts: { cooked_beef: 4 }, urgency: 10, chestDist: 8 }).retrieveScore > 5)
// overlay + survival + harness carry no quota either
const overlay = fs.readFileSync(path.join(__dirname, '..', 'src/mindcraft/src/agent/overlay.js'), 'utf8')
assert(!/targetCarry|deficitCarry/.test(overlay) && overlay.includes('FOOD_INFO_V1'))
const survival = fs.readFileSync(path.join(__dirname, '..', 'src/mindcraft/src/agent/commands/survival.js'), 'utf8')
assert(!/foodDeficit/.test(survival) && survival.includes('foodAcquireScore'))
const harness = fs.readFileSync(path.join(__dirname, '..', 'src/harness/harness.js'), 'utf8')
assert(!harness.includes('food 8+16'))
// ARCH_AUDIT_BATCH1 audit scenario: hp20/food20, carry 0, chest 2 cooked
// must NOT head every queue / trigger surv_food_reserve (>=10).
const auditFull = foodStockDecision({ carryCounts: {}, chestCounts: { cooked_beef: 2 }, urgency: 1.44, hunger: 20, hp: 20, chestDist: 24 })
assert(auditFull.acquireScore < 4, 'full+chest stock acquire low ' + auditFull.acquireScore)
const auditStarving = foodStockDecision({ carryCounts: {}, chestCounts: {}, urgency: 14, hunger: 0, hp: 20 })
assert(auditStarving.acquireScore >= 10, 'starving empty acquire high ' + auditStarving.acquireScore)
const auditRetrieve = foodStockDecision({ carryCounts: {}, chestCounts: { cooked_beef: 4 }, hunger: 2, hp: 20, chestDist: 16 })
assert(auditRetrieve.retrieveScore > auditRetrieve.acquireScore, 'chest retrieve beats acquire when hungry ' + JSON.stringify(auditRetrieve))
console.log('test-food-info PASS emptyAcquire=' + empty.acquireScore + ' some=' + some.acquireScore + ' lots=' + lots.acquireScore)
// FOOD_NIGHT_CALIB_V2 calibrated scale scenarios
const calibFull = foodStockDecision({ carryCounts: {}, chestCounts: { cooked_porkchop: 4 }, hunger: 20, hp: 20, chestDist: 220 })
assert(calibFull.acquireScore < 2.5, 'full stocked acquire low ' + calibFull.acquireScore)
const calibMid = foodStockDecision({ carryCounts: {}, chestCounts: {}, hunger: 14, hp: 20 })
assert(calibMid.acquireScore > 3.2 && calibMid.acquireScore < 6, 'mid hunger empty session worth it ' + calibMid.acquireScore)
const calibStarve = foodStockDecision({ carryCounts: {}, chestCounts: {}, hunger: 0, hp: 20 })
assert(calibStarve.acquireScore >= 9.5, 'starving empty top band ' + calibStarve.acquireScore)
assert(!/acquireScore >= 1[24]\b/.test(src), 'no unreachable old-scale cutpoints')
console.log('FOOD_NIGHT_CALIB_V2 food PASS', calibFull.acquireScore, calibMid.acquireScore, calibStarve.acquireScore)
