// DEATH246_TRIDENT_WATER_ENVELOPE_V1 (2026-12-25 death #246): shore
// water (-40.5,60.9,945.4) hp20; worst-hostile pricing picked a drowned
// 30.6 away (escape 0.82 < dig 1.10) while the trident drowned ~9.9
// below in the same water priced lower (LOS false through lip/water,
// closing=0 thrower, 0.35 certainty prior). Trident hits hp20->15->10,
// isolated-lip swim 0.18 progress, knockback cannot reach a thrower
// 8.6 away, hp7->2->0.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH246_TRIDENT_WATER_ENVELOPE_V1'), 'marker')
assert.ok(src.includes('inWater: typeof isInWaterNow'), 'aquatic geometry wired')
assert.ok(src.includes('ranged geometry escape (knockback cannot reach a thrower)'), 'shore swim ranged branch')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return eval('(' + m[0].replace('function ' + name, 'function') + ')') }
const decide = extract('waterEscapeHostileDecision')
// Replay: in water, drowned 9.9 below, no LOS, closing 0, no hit yet.
const replay = decide({ hostileName: 'drowned', hostileDist: 9.9, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 20, obsSecs: 0, los: false, enclosed: false, inWater: true })
assert.strictEqual(replay.action, 'hostileEscape', 'in-water trident envelope escapes before first hit: ' + replay.reason)
// The far drowned that won the old pricing still allows the dig.
assert.strictEqual(decide({ hostileName: 'drowned', hostileDist: 30.6, closingSpeed: 0.58, recentDamageMs: null, hp: 20, oxygen: 20, obsSecs: 0, los: true, enclosed: false, inWater: true }).action, 'dig', 'far drowned allows dig')
// Landed hit raises certainty: reprices hard at envelope range.
assert.strictEqual(decide({ hostileName: 'drowned', hostileDist: 8.6, closingSpeed: 0, recentDamageMs: 500, hp: 11, oxygen: 20, obsSecs: 6, los: false, enclosed: false, inWater: true }).action, 'hostileEscape', 'fresh trident hit escapes')
// DEATH135 preserved: dry land, still drowned at 8, no damage -> dig.
assert.strictEqual(decide({ hostileName: 'drowned', hostileDist: 8, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 20 }).action, 'dig', 'dry-land still drowned allows dig step')
// AUDIT2125 preserved: enclosed pocket, long no-fire observation.
assert.strictEqual(decide({ hostileName: 'skeleton', hostileDist: 4.2, closingSpeed: 0, recentDamageMs: null, hp: 10, oxygen: 20, obsSecs: 3600, los: true, enclosed: true, inWater: true }).action, 'dig', 'enclosed pocket dig continues')
assert.strictEqual(decide({ hostileName: 'drowned', hostileDist: 9.9, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 20, obsSecs: 600, los: false, enclosed: true, inWater: true }).action, 'dig', 'enclosed long no-fire drowned allows dig')
// Long-observed in-water drowned that never threw: no-fire evidence
// releases the dig (likely no trident / no line), reprices on damage.
assert.strictEqual(decide({ hostileName: 'drowned', hostileDist: 12, closingSpeed: 0, recentDamageMs: null, hp: 20, oxygen: 20, obsSecs: 300, los: true, enclosed: false, inWater: true }).action, 'dig', 'long no-fire in-water drowned allows dig')
console.log('test-death246-trident-water-envelope PASS')
