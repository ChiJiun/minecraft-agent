// DEATH259_CLIFF_FIRST_GOTO_V1 replay: 2026-12-25 death #259, sealed
// roof (-28.5,73,780) hp1/food0. chestStore retrieval goto priced
// corridorDrop=11 expectedDamage=8 cost=25.68, but AUDIT1825 defer
// only ran after gotoOnce failed; the first goto to the second chest
// walked the roof edge and fell y74->64. A lethal priced corridor
// (mechanism damage >= hp) must defer before the first goto spends
// body position; non-lethal priced corridors keep the old behavior
// (pathfinder may detour, traversal/retry defer).
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH259_CLIFF_FIRST_GOTO_V1'), 'marker')
const a = src.indexOf('function cliffCorridorFallDecision')
assert.ok(a > 0); eval(src.slice(a, src.indexOf('// Sample ground columns', a)))
const replay = cliffCorridorFallDecision({ hp: 1, food: 0, carriedSatiety: 0, corridorDrop: 11, dist: 15.7, value: 1, hostileDist: 15 })
assert.strictEqual(replay.action, 'defer'); assert.strictEqual(replay.damage, 8); assert.strictEqual(replay.lethal, true, 'replay lethal: ' + JSON.stringify(replay))
// AUDIT1825 replay retained: hp20 drop18 defers traversal but is not
// lethal, so the first goto may still try a safe detour.
const audit = cliffCorridorFallDecision({ hp: 20, food: 10, corridorDrop: 18, dist: 25.7, value: 1 })
assert.strictEqual(audit.action, 'defer'); assert.strictEqual(audit.lethal, false)
// Flat / small-drop routes proceed and are not lethal.
const flat = cliffCorridorFallDecision({ hp: 1, food: 0, corridorDrop: 3, dist: 6, value: 1 })
assert.strictEqual(flat.action, 'proceed'); assert.strictEqual(flat.lethal, false)
// Wiring order: lethal defer inside goto() precedes its first gotoOnce.
const g = src.indexOf('async function goto (goal')
const deferAt = src.indexOf('DEATH259_CLIFF_FIRST_GOTO_V1 first goto deferred', g)
const firstOnce = src.indexOf('await gotoOnce(goal, ms, label, toolNames)', g)
assert.ok(g > 0 && deferAt > g && firstOnce > deferAt, 'lethal defer before first gotoOnce')
console.log('test-death259-cliff-first-goto PASS', JSON.stringify({ replay, audit, flat }))
