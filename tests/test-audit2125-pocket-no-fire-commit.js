// AUDIT2125_POCKET_NO_FIRE_COMMIT_V1 (2026-12-21): sealed underwater
// pocket (-2.7,54.2,821.7) hp10/food0 for 14+ hours, oxygen full
// (breathable), empty backpack. Skeleton@4.2 closing=0, zero damage
// ever, yet DEATH127 aborted every 187.5s committed hand dig
// (ranged excluded from unreachable evidence; chase-prior floor kept
// contactMs << digRemainingMs) and DEATH135 priced proximity alone
// (escape 4.30 > dig 1.06), so rotation re-entered the same cell
// (repeatFails 1889). Fix: both layers consume continuous
// observation/no-fire evidence; fresh/closing/damage/contact restore
// full abort pricing.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT2125_POCKET_NO_FIRE_COMMIT_V1'), 'marker')
assert.ok(src.includes('obsSecs: typeof hostileStillSecsNow'), 'water caller passes observation clock')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return eval('(' + m[0].replace('function ' + name, 'function') + ')') }
const enclosedDig = extract('enclosedDigHostileDecision')
const waterDecide = extract('waterEscapeHostileDecision')
// Live replay: long-observed skeleton, enclosed breathable pocket,
// 187s dig -> commit continues.
const live = enclosedDig({ hostileName: 'skeleton', hostileDist: 4.2, visible: true, hp: 10, digRemainingMs: 187000, hostileClosingSpeed: 0, stillSecs: 3600, recentDamageMs: null, enclosed: true, eyeWater: true, oxygen: 20 })
assert.strictEqual(live.action, 'continue', 'live pocket dig continues: ' + live.reason)
assert.ok(live.unreachableEvidence > 0.65, 'evidence releases vigilance: ' + live.unreachableEvidence)
// Fresh skeleton sighting keeps DEATH127 abort.
assert.strictEqual(enclosedDig({ hostileName: 'skeleton', hostileDist: 4.2, visible: true, hp: 10, digRemainingMs: 187000, hostileClosingSpeed: 0, stillSecs: 0, recentDamageMs: null, enclosed: true, eyeWater: true, oxygen: 20 }).action, 'abort', 'fresh skeleton aborts')
// Measured closing re-arms abort even after long observation.
assert.strictEqual(enclosedDig({ hostileName: 'skeleton', hostileDist: 4.2, visible: true, hp: 10, digRemainingMs: 187000, hostileClosingSpeed: 2.0, stillSecs: 3600, recentDamageMs: null, enclosed: true, eyeWater: true, oxygen: 20 }).action, 'abort', 'closing skeleton aborts')
// Fresh damage (a landed arrow proves the firing line) aborts.
assert.strictEqual(enclosedDig({ hostileName: 'skeleton', hostileDist: 4.2, visible: true, hp: 10, digRemainingMs: 187000, hostileClosingSpeed: 0, stillSecs: 3600, recentDamageMs: 300, enclosed: true, eyeWater: true, oxygen: 20 }).action, 'abort', 'fresh damage aborts')
// Point-blank always aborts.
assert.strictEqual(enclosedDig({ hostileName: 'skeleton', hostileDist: 2.4, visible: true, hp: 20, digRemainingMs: 500, hostileClosingSpeed: 0, stillSecs: 3600, recentDamageMs: null, enclosed: true }).action, 'abort', 'point-blank aborts')
// DEATH127 original: closing drowned, fresh, still aborts.
assert.strictEqual(enclosedDig({ hostileName: 'drowned', hostileDist: 6, visible: true, hp: 8, digRemainingMs: 6000, hostileClosingSpeed: 2.2, stillSecs: 5, recentDamageMs: null, enclosed: true, eyeWater: true, oxygen: 15 }).action, 'abort', 'closing drowned aborts')
// DEATH135 live replay: no-fire skeleton no longer forces escape.
const wLive = waterDecide({ hostileName: 'skeleton', hostileDist: 4.2, closingSpeed: 0, recentDamageMs: null, hp: 10, oxygen: 20, obsSecs: 3600, los: true, enclosed: true })
assert.strictEqual(wLive.action, 'dig', 'live DEATH135 dig: ' + wLive.reason)
assert.ok(wLive.noFireEvidence > 0.5, 'no-fire evidence priced ' + wLive.noFireEvidence)
// Fresh skeleton keeps hostileEscape.
assert.strictEqual(waterDecide({ hostileName: 'skeleton', hostileDist: 4.2, closingSpeed: 0, recentDamageMs: null, hp: 10, oxygen: 20, obsSecs: 0, los: true, enclosed: true }).action, 'hostileEscape', 'fresh skeleton escapes')
// Fresh damage / contact reprices immediately.
assert.strictEqual(waterDecide({ hostileName: 'skeleton', hostileDist: 4.2, closingSpeed: 0, recentDamageMs: 500, hp: 10, oxygen: 20, obsSecs: 3600, los: true, enclosed: true }).action, 'hostileEscape', 'fresh damage escapes')
assert.strictEqual(waterDecide({ hostileName: 'drowned', hostileDist: 2.2, closingSpeed: 1, recentDamageMs: 800, hp: 11, oxygen: 20, obsSecs: 3600, los: true, enclosed: true }).action, 'hostileEscape', 'contact drowned escapes')
console.log('test-audit2125-pocket-no-fire-commit PASS')
// Geometry is a rate, not a cap: after digging one cell enclosed
// flipped false (live expectedClosing 0.03 -> 1.19, DEATH127
// re-aborted); long no-damage observation still releases the dig,
// fresh near-LOS skeleton still aborts.
assert.strictEqual(enclosedDig({ hostileName: 'skeleton', hostileDist: 4.2, visible: true, hp: 10, digRemainingMs: 187000, hostileClosingSpeed: 0, stillSecs: 600, recentDamageMs: null, enclosed: false, eyeWater: true, oxygen: 20 }).action, 'continue', 'open-geometry long-observed skeleton releases dig')
assert.strictEqual(enclosedDig({ hostileName: 'skeleton', hostileDist: 4.2, visible: true, hp: 10, digRemainingMs: 187000, hostileClosingSpeed: 0, stillSecs: 5, recentDamageMs: null, enclosed: false, eyeWater: true, oxygen: 20 }).action, 'abort', 'fresh open-geometry skeleton aborts')
assert.strictEqual(waterDecide({ hostileName: 'skeleton', hostileDist: 4.2, closingSpeed: 0, recentDamageMs: null, hp: 10, oxygen: 20, obsSecs: 600, los: true, enclosed: false }).action, 'dig', 'open-geometry no-fire skeleton does not force escape')
console.log('test-audit2125 geometry-rate PASS')
