// DEATH236_UNSTUCK_YIELD_V1 + DEATH236_STAIR_RETURN_PRICING_V1 replay:
// 2026-12-24 05:38 Asia/Taipei. escapeEnclosed reached y71 skyClear,
// stale planner unstuck re-dispatched, STAIR_RETURN walked toward mine
// entrance (-21,75,820) 68 horiz / 10 up from (-25.5,65,887.9), dragging
// bot back to y62-65; damage reflex 21:38:38Z skeleton@2.9 hp13->10 only
// stopped goto, watchdog cleared __combatReflex (unstuck exempt,
// pressure 0), unstuckMove vertical/fallback digging continued 15s,
// skeleton 7.6->0.4 shot hp13->0, fleeOrFight never ran.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH236_UNSTUCK_YIELD_V1'), 'marker')
assert.ok(src.includes('DEATH236_STAIR_RETURN_PRICING_V1'), 'stair marker')
assert.ok(!src.includes("'unstuck', 'digIn', 'escapeEnclosed']"), 'no blanket unstuck exemption')
for (const stage of ['entry', 'dig-path', 'vertical', 'pillar', 'fallback', 'escapeEnclosed']) assert.ok(src.includes("death236YieldAtStage('" + stage + "')"), 'stage boundary ' + stage)
assert.ok(src.includes("death236YieldAtStage('stairUp')") && src.includes("death236YieldAtStage('pillarUp')"), 'vertical sub-stage boundaries')
const a = src.indexOf('function stairReturnDecision'); const b = src.indexOf('// VERTICAL_CHOICE_V1', a)
assert.ok(a > 0 && b > a); eval(src.slice(a, b))
const c = src.indexOf('function death236UnstuckYieldDecision'); const d = src.indexOf('const _hostilePrevDist', c)
assert.ok(c > 0 && d > c); eval(src.slice(c, d))

// STAIR_RETURN replay: far shallow entrance after recent surface-clear
// success, skeleton 13 away -> priced out, no drag back underground.
const replay = stairReturnDecision({ pos: { x: -25.5, y: 65, z: 887.9 }, entrance: { x: -21, y: 75, z: 820 }, now: 1000000, hp: 13, hostileDist: 13, surfaceClearAgeMs: 4000 })
assert.strictEqual(replay.tryWalk, false, JSON.stringify(replay))
assert.strictEqual(replay.reason, 'stair-return-priced-out')
assert.ok(replay.score < 0 && replay.horiz > 67 && replay.dy === 10)
// Same far entrance, deep climb, no threat, no stale surface evidence:
// existing stair still worth walking.
assert.strictEqual(stairReturnDecision({ pos: { x: -25, y: 35, z: 888 }, entrance: { x: -21, y: 75, z: 820 }, now: 0, hp: 20 }).tryWalk, true)
// Nearby true stair (original STAIR_RETURN live case) still walks.
assert.strictEqual(stairReturnDecision({ pos: { x: -30, y: 44, z: 876 }, entrance: { x: -37, y: 58, z: 879 }, now: 0 }).tryWalk, true)
// Already surface-clear: escape value collapsed even for a nearer stair.
assert.strictEqual(stairReturnDecision({ pos: { x: -30, y: 65, z: 876 }, entrance: { x: -37, y: 75, z: 879 }, now: 0, surfaceClear: true }).tryWalk, false)
// Fresh damage raises threat cost continuously vs calm same geometry.
const calm = stairReturnDecision({ pos: { x: -30, y: 50, z: 876 }, entrance: { x: -37, y: 65, z: 879 }, now: 0, hostileDist: 8 })
const hit = stairReturnDecision({ pos: { x: -30, y: 50, z: 876 }, entrance: { x: -37, y: 65, z: 879 }, now: 0, hostileDist: 8, recentDamageMs: 0, hp: 10 })
assert.ok(hit.threatCost > calm.threatCost && hit.score < calm.score)

// Yield replay: skeleton@2.9 fresh damage hp10 unsealed -> yield.
const y1 = death236UnstuckYieldDecision({ stage: 'vertical', hostileName: 'skeleton', hostileDist: 2.9, closingSpeed: 1.5, recentDamageMs: 0, hp: 10, enclosed: false, los: true, weapon: true })
assert.strictEqual(y1.yield, true, JSON.stringify(y1)); assert.ok(y1.fresh > 0.99)
// Closing skeleton@3.5 hp7.5, damage 3s old -> still yields.
assert.strictEqual(death236UnstuckYieldDecision({ hostileName: 'skeleton', hostileDist: 3.5, closingSpeed: 2.2, recentDamageMs: 3000, hp: 7.5, enclosed: false, los: true, weapon: true }).yield, true)
// Contact skeleton@0.4 -> yields.
assert.strictEqual(death236UnstuckYieldDecision({ hostileName: 'skeleton', hostileDist: 0.4, closingSpeed: 0, recentDamageMs: 9000, hp: 4.5, enclosed: false, los: true, weapon: true }).yield, true)
// AUDIT0425 calm sealed dig commits: creeper@2.9 closing 0, no damage,
// enclosed, no LOS -> no yield, escape dig not killed all day.
const calmSealed = death236UnstuckYieldDecision({ hostileName: 'creeper', hostileDist: 2.9, closingSpeed: 0, recentDamageMs: null, hp: 20, enclosed: true, los: false, weapon: true })
assert.strictEqual(calmSealed.yield, false, JSON.stringify(calmSealed))
// Stationary distant skeleton, no damage -> commits (watch info).
assert.strictEqual(death236UnstuckYieldDecision({ hostileName: 'skeleton', hostileDist: 13, closingSpeed: 0, recentDamageMs: null, hp: 13, enclosed: false, los: true, weapon: true }).yield, false)
// No hostile -> commits.
assert.strictEqual(death236UnstuckYieldDecision({}).yield, false)

// Watchdog pricing agrees: unstuck under fresh damage interrupts and
// does not clear the combat flag; calm sealed unstuck does not interrupt.
const wd = nonCombatInterruptDecision({ skill: 'unstuck', hostileName: 'skeleton', hostileDist: 2.9, closingSpeed: 1.5, recentDamageMs: 0, hp: 10, weapon: true, enclosed: false, los: true })
assert.strictEqual(wd.interrupt, true, JSON.stringify(wd)); assert.ok(wd.pressure > 0.62)
assert.strictEqual(nonCombatInterruptDecision({ skill: 'unstuck', hostileName: 'creeper', hostileDist: 2.9, closingSpeed: 0, recentDamageMs: null, hp: 20, weapon: true, enclosed: true, los: false }).interrupt, false)
assert.strictEqual(nonCombatInterruptDecision({ skill: 'escapeEnclosed', hostileName: 'skeleton', hostileDist: 3.5, closingSpeed: 2.2, recentDamageMs: 3000, hp: 7.5, weapon: true, enclosed: false, los: true }).interrupt, true)
// Stale-flag guard: fresh damage inside envelope is never cleared.
assert.strictEqual(combatReflexStaleDecision({ flagSet: true, inReflex: false, nearestDist: 2.9, interrupt: false, recentDamageMs: 400 }).clear, false)
assert.strictEqual(combatReflexStaleDecision({ flagSet: true, inReflex: false, nearestDist: 2.9, interrupt: false, recentDamageMs: null }).clear, true)
assert.strictEqual(combatReflexStaleDecision({ flagSet: true, inReflex: false, nearestDist: 27, interrupt: false, recentDamageMs: 400 }).clear, true)
console.log('test-death236-unstuck-yield PASS', JSON.stringify({ replay, y1, calmSealed, wdPressure: wd.pressure }))
