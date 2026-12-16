// RECOVERY_CONTINUITY_V1 replay (danmaku arch 2026-12-16): bot survived a
// day empty-handed (hp20 food6, inventory empty, chestCooked 4 at 175
// blocks, night ~5min away). AUDIT1855 had just deployed, yet at
// 11:03:36Z gatherWood/craftChain were restock-deferred every ~100ms for
// the far chest and the fast-fail breaker escalated their cooldowns
// 15s->120s: (1) urgency crushed the basics' work score to 0.083 vs
// restock 0.229, (2) runSkill's fast-fail breaker still recorded policy
// deferrals, (3) direct re-dispatch re-priced/re-logged despite
// resumeIn30s cooling.
const fs = require('fs'), assert = require('assert')
const bot = fs.readFileSync(__dirname + '/../src/bot/bot.js', 'utf8')
const seg = bot.slice(bot.indexOf('function mineRestockDecision'), bot.indexOf('function kitGapNow'))
const { mineRestockDecision } = new Function(seg + ';return {mineRestockDecision}')()
// Replay: empty kit, far chest -> local rebuilding wins, no defer.
const replay = mineRestockDecision({ urgency: 10.24, carryCooked: 0, chestCooked: 4, chestDist: 175, kitGap: 1 })
assert.strictEqual(replay.action, 'mine', 'empty kit + far chest: rebuild locally ' + JSON.stringify(replay))
assert.ok(replay.workScore > replay.mineScore, 'kit gap raises work score')
// Same state with a full kit: far chest restock still wins (unchanged).
assert.strictEqual(mineRestockDecision({ urgency: 10.24, carryCooked: 0, chestCooked: 4, chestDist: 175, kitGap: 0 }).action, 'restock')
// Near chest: eat first even empty-handed (trip is short and feasible).
assert.strictEqual(mineRestockDecision({ urgency: 10.24, carryCooked: 0, chestCooked: 4, chestDist: 20, kitGap: 1 }).action, 'restock', 'near chest still wins')
// Continuous in both kit gap and distance (no binary empty/not-empty rule).
const w = (kitGap, chestDist) => mineRestockDecision({ urgency: 10.24, carryCooked: 0, chestCooked: 4, chestDist, kitGap }).workScore
assert.ok(w(1, 175) > w(0.5, 175) && w(0.5, 175) > w(0, 175), 'work score continuous in kitGap')
assert.ok(w(1, 60) > w(1, 175), 'recovery value decays with chest distance')
// Carried food path unaffected: eat-carried still defers basics.
assert.strictEqual(mineRestockDecision({ urgency: 10, carryCooked: 2, chestCooked: 0, kitGap: 1 }).action, 'restock')
// Wiring: kit pricing only for rebuilding basics; breaker skips defers;
// cooling tasks defer silently before re-pricing.
assert.ok(bot.includes("kitGap: (taskName === 'gatherWood' || taskName === 'craftChain') ? kitGapNow() : 0"))
assert.ok(bot.includes('function kitGapNow'))
assert.ok(bot.includes('!(meta.policyDeferred || peekPolicyDefer(name))'), 'fast-fail breaker skips policy deferrals')
assert.ok(bot.includes('if (_pd) meta.policyDeferred = true'), 'embedded defer flag survives takePolicyDefer')
const inner = bot.slice(bot.indexOf('async function runSkillInner'))
assert.ok(inner.indexOf("dispatchCoolingDecision(name, taskCooling(name)) === 'defer') return markPolicyDefer(name)") < inner.indexOf('RESTOCK_DEFER_TASKS.has(name)'), 'cooling silent-defer precedes restock re-pricing')
assert.ok(bot.includes('function chestRetrievalBlockedNow'), 'enclosed migration chest block priced in restock')
assert.ok(bot.includes('__policyDeferUntil = { ...(globalThis.__policyDeferUntil || {}), [name]: Date.now() + 30000 }'), 'migration gate cools instead of spin-redispatch')
console.log('test-recovery-continuity PASS', replay)
