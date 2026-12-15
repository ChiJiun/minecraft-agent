// STRATEGY_DEATH_STORE_V2 regression: 2026-12-15 21:30 hp1.8 stone kit+coal29,
// goal showed only strategy-death while travelling 58 blocks to chest at night;
// after respawn reset loop kept jumping, retrieve went to wrong chest.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
const seg = src.slice(src.indexOf('function strategyStoreDecision'), src.indexOf('function breadPlan'))
const { strategyStoreDecision } = new Function(seg + ';return {strategyStoreDecision} ')()
const dseg = src.slice(src.indexOf('function deathCostDecision'), src.indexOf('function deathCost ()'))
const { deathCostDecision } = new Function(dseg + ';return {deathCostDecision}')()

// incident inventory value is high, never skip
const incident = [
  { name: 'birch_log', count: 4 }, { name: 'birch_planks', count: 12 }, { name: 'black_wool', count: 1 },
  { name: 'coal', count: 29 }, { name: 'cobblestone', count: 26 }, { name: 'crafting_table', count: 3 },
  { name: 'dirt', count: 25 }, { name: 'oak_door', count: 1 }, { name: 'raw_iron', count: 1 },
  { name: 'stone_axe', count: 1 }, { name: 'stone_pickaxe', count: 1 }, { name: 'stone_sword', count: 1 }, { name: 'torch', count: 4 }
]
const v = deathCostDecision(incident).itemValue
assert.ok(v > 40, 'incident kit valuable: ' + v)
// hp1.8 night hostile, chest 58 away, planks can place chest -> place nearby, do not travel, do not skip
assert.strictEqual(strategyStoreDecision({ value: v, chestDist: 58, canPlaceChest: true, hp: 1.8, hostileDist: 8, night: true, retrieveDist: 80 }).action, 'place_chest')
// valuable, chest near, safe -> store nearest
assert.strictEqual(strategyStoreDecision({ value: v, chestDist: 10, canPlaceChest: true, hp: 10, hostileDist: 999, night: false }).action, 'store_nearest')
// valuable, no chest, cannot place -> abort, never suicide losing kit
assert.strictEqual(strategyStoreDecision({ value: v, chestDist: 999, canPlaceChest: false, hp: 6, hostileDist: 999, night: false }).action, 'abort_no_store')
// stone pickaxe alone is valuable enough to store (earlier lost x2 as "low value")
const vp = deathCostDecision([{ name: 'stone_pickaxe', count: 2 }, { name: 'cobblestone', count: 46 }, { name: 'dirt', count: 13 }]).itemValue
assert.ok(vp >= 8, 'stone pickaxes valuable: ' + vp)
assert.notStrictEqual(strategyStoreDecision({ value: vp, chestDist: 60, canPlaceChest: true, hp: 6, hostileDist: 999, night: false }).action, 'skip_low')
// truly low value: dirt/cobble/stick only -> skip, no drag
const vl = deathCostDecision([{ name: 'dirt', count: 20 }, { name: 'cobblestone', count: 16 }, { name: 'stick', count: 4 }]).itemValue
assert.strictEqual(strategyStoreDecision({ value: vl, valuableCount: 0, chestDist: 58, canPlaceChest: true, hp: 6, hostileDist: 999, night: true }).action, 'skip_low')
// wiring: goal shows store-first, deposit before reset, respawn stops loop, retrieve actual chest
for (const k of ['STRATEGY_DEATH_STORE_V2', '策略死亡先存物資:存箱驗證後才重置', '物資已存箱驗證',
  'placeStrategyChest', 'knownChestPositions', 'retrieveStrategyDeposit', '回實際存入箱取回物資',
  '已死亡重生,舊重置取消', 'deaths0']) assert.ok(src.includes(k), k)
const reset = src.slice(src.indexOf('async function strategyDeathReset'), src.indexOf('async function retrieveStrategyDeposit'))
assert.ok(reset.indexOf('depositAllValuables(storeDec)') < reset.indexOf('pillarUp'), 'deposit before suicide pillar')
assert.ok(reset.includes("storeDec.action === 'abort_no_store'"), 'abort path')
console.log('test-strategy-store PASS value=' + v)
