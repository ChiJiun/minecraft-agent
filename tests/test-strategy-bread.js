// STRATEGY_DEATH_V1 + BREAD_CHAIN_V1 regression
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
// extract pure functions and eval in isolation
const seg = src.slice(src.indexOf('function strategyDeathDecision'), src.indexOf('function foodExpeditionOk'))
const SEED_RESERVE = { wheat_seeds: 4 }
const { strategyDeathDecision, breadPlan, seedPlantPlan } = new Function('SEED_RESERVE', seg + ';return {strategyDeathDecision,breadPlan,seedPlantPlan}')(SEED_RESERVE)
const base = { hp: 6, food: 2, cooked: 0, chestCooked: 0, rawEdible: 0, nearQuickFood: false, chestKnown: true, chestDist: 10, respawnSafe: true, chestToRespawnDist: 20, secondsToSpawn: 600, hostileNear: false, sinceStrategyDeathMs: 99e6, sinceRespawnMs: 99e6, inWater: false, enclosed: false }
assert.strictEqual(strategyDeathDecision(base).eligible, true, 'low hp starving stored safe -> eligible')
assert.strictEqual(strategyDeathDecision({ ...base, hp: 20, food: 20 }).eligible, false, 'healthy never')
assert.strictEqual(strategyDeathDecision({ ...base, cooked: 2 }).eligible, false, 'has food never')
assert.strictEqual(strategyDeathDecision({ ...base, nearQuickFood: true }).eligible, false, 'near food first')
assert.strictEqual(strategyDeathDecision({ ...base, respawnSafe: false, lowValue: true }).eligible, true, 'V2 no bed low-value still resets')
assert.strictEqual(strategyDeathDecision({ ...base, secondsToSpawn: 60, enclosed: true, lowValue: true }).eligible, true, 'V2 night/enclosed no longer blocks')
assert.strictEqual(strategyDeathDecision({ ...base, sinceStrategyDeathMs: 60000, lowValue: true }).eligible, true, 'V2 no once-per-day gate')
assert.strictEqual(strategyDeathDecision({ ...base, sinceRespawnMs: 60000, lowValue: true }).eligible, true, 'V2 no just-respawned gate')
assert.strictEqual(strategyDeathDecision({ ...base, chestDist: 99 }).eligible, false, 'valuables + chest too far blocks')
assert.strictEqual(strategyDeathDecision({ ...base, chestDist: 99, lowValue: true }).eligible, true, 'low-value chest distance irrelevant')
assert.strictEqual(strategyDeathDecision({ ...base, hp: 10, food: 0 }).eligible, true, 'food0 hp10 eligible (live case, but night/no-bed blockers apply separately)')
// bread: 3 wheat = 1 loaf, keep 4 wheat only after cooked>=4, cap at 24 deficit
assert.deepStrictEqual(breadPlan(9, 0), { keepWheat: 0, loaves: 3, wheatUsed: 9 })
assert.deepStrictEqual(breadPlan(10, 4), { keepWheat: 4, loaves: 2, wheatUsed: 6 })
assert.deepStrictEqual(breadPlan(6, 23), { keepWheat: 4, loaves: 0, wheatUsed: 0 })
assert.deepStrictEqual(breadPlan(90, 0).loaves, 24, 'cap 8+16')
assert.deepStrictEqual(seedPlantPlan(12), { plant: 8, reserve: 4 })
assert.deepStrictEqual(seedPlantPlan(4), { plant: 0, reserve: 4 }, 'seed reserve never planted')
// wiring assertions
for (const k of ['depositAllValuables', 'strategy_death', 'retrievePending', 'craftBread', 'applyBoneMeal', '農場鏈優先', '耕地須水源4格內', 'strategyDeathReset']) assert.ok(src.includes(k), k)
console.log('test-strategy-bread PASS')
