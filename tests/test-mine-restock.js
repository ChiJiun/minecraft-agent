// MINE_RESTOCK_V1 (danmaku arch 2026-12-16): hunger 2 / urgency 12.04, zero
// carried cooked food, chest cooked 7, overloaded pack at night, yet
// staircaseMine kept running and the goal thrashed. Mining must yield to a
// feasible shelter/restock/eat path by continuous score, not a binary gate.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const botSrc = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(botSrc.includes('MINE_RESTOCK_V1'), 'MINE_RESTOCK_V1 present')
const seg = botSrc.slice(botSrc.indexOf('function mineRestockDecision'), botSrc.indexOf('function mineRestockDecisionNow'))
const { mineRestockDecision } = new Function(seg + ';return {mineRestockDecision}')()
// Replay of the reported state.
const replay = mineRestockDecision({ urgency: 12.04, carryCooked: 0, chestCooked: 7, carryRaw: 0, storageExcess: 300, chestDist: 20 })
assert.strictEqual(replay.action, 'restock', 'hunger2 chest food restocks before mining')
assert.strictEqual(replay.pathKind, 'chest-restock')
// Fed with carried food: mining proceeds.
assert.strictEqual(mineRestockDecision({ urgency: 1, carryCooked: 4, chestCooked: 8, chestDist: 20 }).action, 'mine', 'fed miner keeps mining')
// No feasible restock path: mining is not blocked into idle thrash.
assert.strictEqual(mineRestockDecision({ urgency: 12, carryCooked: 0, chestCooked: 0, carryRaw: 0 }).action, 'mine', 'no food anywhere does not idle-block mining')
// Carried cooked food at high urgency: eat first.
assert.strictEqual(mineRestockDecision({ urgency: 10, carryCooked: 2, chestCooked: 0 }).pathKind, 'eat-carried')
// Chest cooling (unreachable/failed) discounts the path so defer cannot loop.
const cooling = mineRestockDecision({ urgency: 12.04, carryCooked: 0, chestCooked: 7, chestDist: 20, chestCooling: true })
assert.ok(cooling.restockScore < replay.restockScore, 'cooling chest scores lower')
// Score is continuous in urgency.
const low = mineRestockDecision({ urgency: 3, carryCooked: 0, chestCooked: 7, chestDist: 20 }).restockScore
const high = mineRestockDecision({ urgency: 9, carryCooked: 0, chestCooked: 7, chestDist: 20 }).restockScore
assert.ok(high > low, 'restock score rises with urgency')
// Wiring: runSkillInner defers mining tasks; nightRoutine can dispatch
// chestStore for restock even when storage alone would not trigger it.
assert.ok(botSrc.includes("log('[mine restock defer] MINE_RESTOCK_V1"), 'defer log wired')
assert.ok(botSrc.includes("mineRestockDecisionNow().action === 'restock') && !taskCooling('chestStore')"), 'night chest restock wired')
console.log('test-mine-restock PASS')
