// AUDIT1525_CACHED_CORRIDOR_FALL_V1 (2026-12-26 15:25 Taipei audit):
// dawn exit hp5.5/food0, gatherWood rotated cached cliff-top oaks.
// First corridor expectedDamage6 (lethal) deferred pre-move by
// DEATH259, but the next cached oak priced expectedDamage3 /
// unrecovered3.0 (action=defer) and the first goto still spent body
// position: fell y71->67, hp5.5->3.5, zero logs. Cached-place travel
// now prices the corridor before moving and rotates defer-priced
// facts via unreachable evidence instead of travelling.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1525_CACHED_CORRIDOR_FALL_V1'), 'marker present')
const gotoCached = src.slice(src.indexOf('async function gotoCachedPlace'), src.indexOf('\n}\n', src.indexOf('async function gotoCachedPlace'))) // whole function: DEATH265 exposure pricing pushed gotoNear past a fixed 1600-char window
assert.ok(gotoCached.includes('corridorFallPriceNow(target'), 'corridor priced before travel')
assert.ok(gotoCached.indexOf("corridorFallPriceNow(target") < gotoCached.indexOf('gotoNear(target'), 'pricing precedes gotoNear')
assert.ok(gotoCached.includes("recordPlaceMemory('unreachable'"), 'defer rotates cache')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const cliff = extract('cliffCorridorFallDecision')
// Replay: hp5.5 food0, corridorDrop5.7 (damage3), dist10.4, value1.
const replay = cliff({ hp: 5.5, food: 0, carriedSatiety: 0, corridorDrop: 5.7, dist: 10.4, value: 1, hostileDist: 999 })
assert.strictEqual(replay.damage, 3, 'replay damage ' + JSON.stringify(replay))
assert.strictEqual(replay.unrecovered, 3, 'replay unrecovered')
assert.strictEqual(replay.action, 'defer', 'replay defer-priced, must not travel')
// Same corridor at full hp/food with carried satiety: recoverable, travel.
assert.strictEqual(cliff({ hp: 20, food: 20, carriedSatiety: 8, corridorDrop: 5.7, dist: 10.4, value: 1, hostileDist: 999 }).action, 'proceed', 'healthy bot still travels')
// Flat corridor at replay vitals: no fall price, travel.
assert.strictEqual(cliff({ hp: 5.5, food: 0, carriedSatiety: 0, corridorDrop: 2, dist: 10.4, value: 1, hostileDist: 999 }).action, 'proceed', 'flat cached target still travels')
// Higher caller value can outweigh the same price (information, not veto).
assert.strictEqual(cliff({ hp: 5.5, food: 0, carriedSatiety: 0, corridorDrop: 5.7, dist: 10.4, value: 3, hostileDist: 999 }).action, 'proceed', 'high-value target outweighs price')
console.log('test-audit1525-cached-corridor-fall PASS')
