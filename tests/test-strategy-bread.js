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
assert.strictEqual(strategyDeathDecision({ ...base, respawnSafe: false }).eligible, false, 'unsafe respawn (no bed) never')
assert.strictEqual(strategyDeathDecision({ ...base, secondsToSpawn: 60 }).eligible, false, 'night never')
assert.strictEqual(strategyDeathDecision({ ...base, sinceStrategyDeathMs: 60000 }).eligible, false, 'once per game day')
assert.strictEqual(strategyDeathDecision({ ...base, sinceRespawnMs: 60000 }).eligible, false, 'just respawned never')
assert.strictEqual(strategyDeathDecision({ ...base, chestDist: 99 }).eligible, false, 'chest too far')
assert.strictEqual(strategyDeathDecision({ ...base, hp: 10, food: 0 }).eligible, true, 'food0 hp10 eligible (live case, but night/no-bed blockers apply separately)')
// FOOD_INFO_V1 bread: 3 wheat = 1 loaf, no stock quota caps baking;
// wheat kept for breeding only as marginal bread value decays
assert.strictEqual(breadPlan(9, 0).loaves, 3)
assert.strictEqual(breadPlan(90, 0).loaves, 30, 'no 24-loaf quota cap')
assert(breadPlan(30, 100, { breeding: true }).keepWheat > breadPlan(30, 0, { breeding: true }).keepWheat,
  'high stock value -> keep more wheat for breeding')
assert.deepStrictEqual(seedPlantPlan(12), { plant: 8, reserve: 4 })
assert.deepStrictEqual(seedPlantPlan(4), { plant: 0, reserve: 4 }, 'seed reserve never planted')
// wiring assertions
for (const k of ['depositAllValuables', 'strategy_death', 'retrievePending', 'craftBread', 'applyBoneMeal', '[bread chain]', 'waters.some', 'strategyDeathReset']) assert.ok(src.includes(k), k)
console.log('test-strategy-bread PASS')
