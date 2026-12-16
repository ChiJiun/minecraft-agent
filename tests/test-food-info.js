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
console.log('test-food-info PASS emptyAcquire=' + empty.acquireScore + ' some=' + some.acquireScore + ' lots=' + lots.acquireScore)
