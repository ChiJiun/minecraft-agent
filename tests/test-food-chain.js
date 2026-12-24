// FOOD_CHAIN_V2 tests: extract pure decision functions from bot.js
const fs = require('fs')
const assert = require('assert')
const src = fs.readFileSync(process.argv[2] || 'src/bot/bot.js', 'utf8')
globalThis.FOOD_VALUE = require('./harness/extract').globalDecl('FOOD_VALUE') // test harness: bot.js helper the extracted code calls
function extract (name) {
  const i = src.indexOf('function ' + name)
  assert(i >= 0, name + ' missing')
  let depth = 0; let j = src.indexOf(') {', i) + 2
  for (let k = j; k < src.length; k++) { if (src[k] === '{') depth++; if (src[k] === '}' && --depth === 0) return src.slice(i, k + 1) }
  throw new Error('unbalanced ' + name)
}
const RAW_COOKED_GAIN={beef:8,porkchop:8,chicken:6,mutton:6,rabbit:5,cod:5,salmon:6}; eval(extract('foodSourcePlan')); eval(extract('farmEmptyDecision'))
// stranded furnace output first, then cook raw
assert.deepStrictEqual(foodSourcePlan({ pendingFurnace: true, raw: 3, animals: 2, farm: true })[0], 'retrieveFurnace')
assert.strictEqual(foodSourcePlan({ raw: 3, animals: 2 })[0], 'cook')
// empty farm: seeds/reseed before farmCycle loop
const p = foodSourcePlan({ animals: 0, farm: true, farmEmpty: true, seeds: 0, wheat: 0 })
assert(p.includes('seedsReseed') && !p.includes('farmCycle'), p.join(','))
// farm with crops: farmCycle
assert(foodSourcePlan({ farm: true, farmEmpty: false, seeds: 2 }).includes('farmCycle'))
// wheat -> bread before hunt
assert(foodSourcePlan({ wheat: 6, animals: 3 }).indexOf('bread') < foodSourcePlan({ wheat: 6, animals: 3 }).indexOf('hunt'))
assert.strictEqual(farmEmptyDecision({ mature: false, immature: false, seeds: 0, wheat: 0 }), true)
assert.strictEqual(farmEmptyDecision({ mature: false, immature: true, seeds: 0, wheat: 0 }), false)
assert.strictEqual(farmEmptyDecision({ mature: false, immature: false, seeds: 4, wheat: 0 }), false)
// regression guards in source
assert(src.includes('memory.pendingFurnace = {'), 'pending furnace record')
assert(src.includes('retrievePendingFurnace'), 'retrieval')
assert(!/cookFood[\s\S]{0,400}ensureBasics\(\)/.test(src.slice(src.indexOf('async function cookFood'), src.indexOf('async function cookFood') + 600)), 'cookFood must not detour ensureBasics')
assert(src.includes("fish: () =>"), 'fish skill registered')
eval(extract('rawReserveDecision'))
assert.strictEqual(rawReserveDecision({name:'chicken',cookOpp:0.9,hp:9}), true)
assert.strictEqual(rawReserveDecision({name:'chicken',cookOpp:0.9,hp:5}), false)
assert.strictEqual(rawReserveDecision({name:'beef',cookOpp:0.1,hp:9}), false)
assert.strictEqual(rawReserveDecision({name:'bread',cookOpp:0.9,hp:9}), false)
console.log('test-food-chain PASS')
// appended checks run via second invocation guard
