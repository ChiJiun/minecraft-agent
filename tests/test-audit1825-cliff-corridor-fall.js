// AUDIT1825_CLIFF_CORRIDOR_FALL_V1 replay: 2026-12-24 18:17 Taipei,
// collectFood chose wheat-seed grass (-48,80,761) 37.8 blocks away at
// the same height (own y79, hp20, food10, oak_planks x4, no carried
// food). Endpoint height priced it free; the corridor crossed a cliff.
// goto timed out deciding paths while partial movement spent position,
// dig-path steps advanced y79-80 to (-35.5,80,783.5), retry goto walked
// the cliff lip to (-31.8,79.7,783.5), body fell to y62: ~18 blocks,
// 15 damage, hp20->5. Corridor drop must enter continuous pricing:
// expected damage ceil(drop-3) (mechanism) vs hp and regen capacity
// (hunger>=18 mechanism + carried satiety), weighed vs target value.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1825_CLIFF_CORRIDOR_FALL_V1'), 'marker')
assert.ok(src.includes("log('[seed collection] AUDIT1825_CLIFF_CORRIDOR_FALL_V1 grass deferred'"), 'collectSeeds wiring')
assert.ok(src.includes("log('[dig path] AUDIT1825_CLIFF_CORRIDOR_FALL_V1 traversal deferred'"), 'goto traversal wiring')
assert.ok(src.includes("log('[dig path] AUDIT1825_CLIFF_CORRIDOR_FALL_V1 retry deferred after'"), 'retry wiring')
assert.ok(src.includes("log('[dig path] AUDIT1825_CLIFF_CORRIDOR_FALL_V1 segment deferred'"), 'segments wiring')
assert.ok(src.includes("log('[dig path] AUDIT1825_CLIFF_CORRIDOR_FALL_V1 detour deferred'"), 'detour wiring')
const a = src.indexOf('function cliffCorridorFallDecision'); const b = src.indexOf('let __digPathBusy', a)
assert.ok(a > 0 && b > a); eval(src.slice(a, src.indexOf('// Sample ground columns', a)))
// Replay: seed value, corridor drop 18, hp20 food10, no carried food.
const replay = cliffCorridorFallDecision({ hp: 20, food: 10, carriedSatiety: 0, corridorDrop: 18, dist: 37.8, value: 0.35, hostileDist: 999 })
assert.strictEqual(replay.action, 'defer', 'replay cliff corridor defers seed target: ' + JSON.stringify(replay))
assert.strictEqual(replay.damage, 15); assert.strictEqual(replay.unrecovered, 15)
// Same corridor at generic goto unit value also defers (traversal/retry).
assert.strictEqual(cliffCorridorFallDecision({ hp: 20, food: 10, carriedSatiety: 0, corridorDrop: 18, dist: 25.7, value: 1 }).action, 'defer')
// Flat near target retained: drop<=3 is damage-free (mechanism).
const flat = cliffCorridorFallDecision({ hp: 20, food: 10, carriedSatiety: 0, corridorDrop: 3, dist: 6, value: 0.35 })
assert.strictEqual(flat.action, 'proceed'); assert.strictEqual(flat.damage, 0); assert.strictEqual(flat.cost, 0)
// Near seed grass with a small priced drop still proceeds.
assert.strictEqual(cliffCorridorFallDecision({ hp: 20, food: 10, corridorDrop: 4, dist: 8, value: 0.35 }).action, 'proceed')
// Recoverable damage prices lower than unrecovered: full hunger +
// carried food can regen a 6-block drop (damage 3) for a unit-value goal.
const rec = cliffCorridorFallDecision({ hp: 20, food: 20, carriedSatiety: 6, corridorDrop: 6, dist: 20, value: 1 })
assert.strictEqual(rec.action, 'proceed'); assert.strictEqual(rec.unrecovered, 0)
const unrec = cliffCorridorFallDecision({ hp: 20, food: 10, carriedSatiety: 0, corridorDrop: 6, dist: 20, value: 1 })
assert.ok(unrec.cost > rec.cost, 'unrecovered damage costs more')
// Low hp amplifies the same drop (share of remaining hp).
assert.ok(cliffCorridorFallDecision({ hp: 5, food: 8, corridorDrop: 8, dist: 15, value: 1 }).cost >
  cliffCorridorFallDecision({ hp: 20, food: 8, corridorDrop: 8, dist: 15, value: 1 }).cost)
// Hostile-close fleeing discount: same corridor prices cheaper.
assert.ok(cliffCorridorFallDecision({ hp: 20, food: 10, corridorDrop: 12, dist: 20, value: 1, hostileDist: 4 }).cost <
  cliffCorridorFallDecision({ hp: 20, food: 10, corridorDrop: 12, dist: 20, value: 1, hostileDist: 999 }).cost)
console.log('test-audit1825-cliff-corridor-fall PASS', JSON.stringify({ replay, flat, rec }))
