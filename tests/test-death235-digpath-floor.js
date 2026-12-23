// DEATH235_DIGPATH_FLOOR_V1 replay: 2026-12-24 04:18 Taipei, hp7/food1
// empty-handed at cliff edge (6.5,79,905.4). Manual walk aborted on the
// drop (safeDrop=2) but dig-path tunnel assumed a solid support cell in
// the front column; up-cells were air over the cliff, advance goto +
// blind forward/jump stepped into void y79->66, fall death. The landing
// column floor must be scanned and the real drop priced by fall-damage
// mechanics (ceil(drop-3)) vs hp before any tunnel advance.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH235_DIGPATH_FLOOR_V1'), 'marker')
assert.ok(src.includes("log('[dig path] DEATH235_DIGPATH_FLOOR_V1 landing floor priced'"), 'tunnel wiring log')
const a = src.indexOf('function death235DigPathFloorDecision'); const b = src.indexOf('let __digPathBusy', a)
assert.ok(a > 0 && b > a); eval(src.slice(a, b))
// Death replay: hp7, cliff column ground 13 below landing, no scaffold.
const replay = death235DigPathFloorDecision({ hp: 7, food: 1, drop: 13, landing: 'solid', scaffold: 0, hostileDist: 15.9 })
assert.strictEqual(replay.action, 'abort', 'lethal cliff drop aborts tunnel: ' + JSON.stringify(replay))
assert.strictEqual(replay.damage, 10); assert.strictEqual(replay.lethal, true); assert.strictEqual(replay.cap, 2)
// Same cliff with dirt carried: bridge the support cell instead of jumping.
assert.strictEqual(death235DigPathFloorDecision({ hp: 7, drop: 13, landing: 'solid', scaffold: 10, hostileDist: 15.9 }).action, 'bridge')
// Normal tunnel steps still advance: support at landing-1 (drop 0),
// one-block step down, and a survivable priced drop at full hp.
assert.strictEqual(death235DigPathFloorDecision({ hp: 7, drop: 0, landing: 'solid', scaffold: 0 }).action, 'advance')
assert.strictEqual(death235DigPathFloorDecision({ hp: 7, drop: 2, landing: 'solid', scaffold: 0 }).action, 'advance')
assert.strictEqual(death235DigPathFloorDecision({ hp: 20, drop: 4, landing: 'solid', scaffold: 0 }).action, 'advance')
// Drop beyond cap but non-lethal with no scaffold: abort to detour/replan,
// risk priced continuously below the lethal replay.
const priced = death235DigPathFloorDecision({ hp: 20, drop: 6, landing: 'solid', scaffold: 0 })
assert.strictEqual(priced.action, 'abort'); assert.strictEqual(priced.damage, 3); assert.ok(priced.risk < replay.risk)
// Unknown-depth and lava columns never advance; lava is not bridged over
// by this step (next strategy decides), water landing has no fall damage.
assert.strictEqual(death235DigPathFloorDecision({ hp: 20, drop: null, landing: 'unknown', scaffold: 0 }).action, 'abort')
assert.strictEqual(death235DigPathFloorDecision({ hp: 20, drop: null, landing: 'unknown', scaffold: 5 }).action, 'bridge')
assert.strictEqual(death235DigPathFloorDecision({ hp: 20, landing: 'lava', scaffold: 5 }).action, 'abort')
assert.strictEqual(death235DigPathFloorDecision({ hp: 2, landing: 'water', scaffold: 0 }).action, 'advance')
// Hostile pressure raises the survivable-step cap by one (fleeing trade).
assert.strictEqual(death235DigPathFloorDecision({ hp: 7, drop: 3, landing: 'solid', scaffold: 0, hostileDist: 5 }).action, 'advance')
console.log('test-death235-digpath-floor PASS', JSON.stringify({ replay, priced }))
