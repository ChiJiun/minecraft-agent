// AUDIT0555_STORE_TRAP_V1: hp7.1/food15 store-all reset failed underground,
// naked bot looped store-first to unreachable chest below (goto No path, aborted).
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
const seg = src.slice(src.indexOf('function strategyDeathDecision'), src.indexOf('function strategyStoreDecision'))
const { strategyDeathDecision, strategyResetFeasibility, strategyAbortDecision } =
  new Function(seg + ';return {strategyDeathDecision,strategyResetFeasibility,strategyAbortDecision}')()
const base = { cooked: 0, rawEdible: 0, chestCooked: 0, nearQuickFood: false, chestKnown: true, chestDist: 8, hostileNear: false, inWater: false, lowValue: false }
// incident: hp7.1 food15, forage opportunity beats store-all reset
assert.ok(!strategyDeathDecision({ ...base, hp: 7.1, food: 15 }).eligible) // forage branch omits eligible; callers read it as falsy
// truly starving low hp: reset still eligible
assert.strictEqual(strategyDeathDecision({ ...base, hp: 7.1, food: 0 }).eligible, true)
// trapped underground (no forage opportunity): reset eligible even at food15
assert.strictEqual(strategyDeathDecision({ ...base, hp: 7.1, food: 15, trapped: true }).eligible, true)
// feasibility: ceiling + no pickaxe (tools already stored) = infeasible, do not deposit
assert.strictEqual(strategyResetFeasibility({ hp: 7.1, clearAbove: 0, ceilingDiggable: true, hasPickaxe: false, pillarBlocks: 16 }).feasible, false)
// AUDIT0625: the pickaxe counts only if it stays out of the chest (retainedPickaxe); hasPickaxe before deposit is not enough
assert.strictEqual(strategyResetFeasibility({ hp: 7.1, clearAbove: 0, ceilingDiggable: true, hasPickaxe: true, pillarBlocks: 16 }).feasible, false)
assert.strictEqual(strategyResetFeasibility({ hp: 7.1, clearAbove: 0, ceilingDiggable: true, retainedPickaxe: true, pillarBlocks: 16 }).feasible, true)
assert.strictEqual(strategyResetFeasibility({ hp: 7.1, clearAbove: 20, ceilingDiggable: false, hasPickaxe: false, pillarBlocks: 16 }).feasible, true)
assert.strictEqual(strategyResetFeasibility({ hp: 7.1, clearAbove: 20, ceilingDiggable: false, hasPickaxe: false, pillarBlocks: 2 }).feasible, false)
// abort: cooldown grows, next action retrieve/dig when gear stored
assert.ok(strategyAbortDecision({ attempts: 2, retrievePending: true }).cooldownMs > strategyAbortDecision({ attempts: 1 }).cooldownMs)
assert.strictEqual(strategyAbortDecision({ attempts: 1, retrievePending: true }).nextAction, 'retrieve_or_dig_to_chest')
assert.strictEqual(strategyAbortDecision({ attempts: 1, trapped: true }).nextAction, 'escape_underground')
// wiring: feasibility before deposit, abort cooldown gate, dig toward chest, retrieve backoff, dig-down stairs
for (const k of ['AUDIT0555_STORE_TRAP_V1', 'recordStrategyAbort', 'resetFeasibilityNow', 'abort cooldown',
  'digging toward it', 'retrieval backoff', 'retrieveNextAt', 'strategyDeathAbort']) assert.ok(src.includes(k), k)
const reset = src.slice(src.indexOf('async function strategyDeathReset'), src.indexOf('async function retrieveStrategyDeposit'))
assert.ok(reset.indexOf('resetFeasibilityNow()') < reset.indexOf('depositAllValuables(storeDec)'), 'feasibility before deposit')
// dig-down stair cells: moved into digPathTunnelCells (DANMAKU_ARCH_FOOD_TUNNEL_V1)
const digPathTunnelCells = new Function('return (' + require('./harness/extract').extractDecl('digPathTunnelCells') + ')')()
assert.ok(digPathTunnelCells(-2).some(([dx, dy]) => dx === 0 && dy === -1), 'dig-down stair cells')
console.log('test-store-trap PASS')
