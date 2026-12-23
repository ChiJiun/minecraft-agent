// AUDIT0125_PLACE_RETENTION_DIVERSITY_V1 replay: 2026-12-24 01:25 Taipei.
// Live places.resources saturated at 200 with ores only (coal 70, copper
// 43, emerald 41, iron 19, redstone 19, lapis 8) and zero _log entries;
// gatherWood cached-tree lookup always 'no usable cached place', 14
// tree-not-found, full daylight zero logs, food 16->7. Retention priced
// facts independently (ore 80 > fresh log 60), evicting logs on insert.
// Marginal-information pricing must keep diverse names.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
const seg = src.slice(src.indexOf('function placeRetentionDecision'), src.indexOf('function cachedPlaceDecision'))
const { placeRetentionDecision } = new Function(seg + ';return {placeRetentionDecision}')()
const now = Date.now()
const mk = (name, i, ageMs = 0) => ({ name, x: i, y: 64, z: 800, seenAt: now - ageMs })
// incident replay: 200 fresh ores + 1 fresh oak_log, cap 200 -> log kept
const ores = []
for (const [n, c] of [['coal_ore', 70], ['copper_ore', 43], ['emerald_ore', 41], ['iron_ore', 19], ['deepslate_redstone_ore', 15], ['lapis_ore', 8], ['redstone_ore', 4]]) {
  for (let i = 0; i < c; i++) ores.push(mk(n, ores.length))
}
assert.strictEqual(ores.length, 200)
let r = placeRetentionDecision([...ores, mk('oak_log', 999)], 200, now)
assert.strictEqual(r.kept.length, 200)
assert.ok(r.kept.some(e => e.name === 'oak_log'), 'fresh log survives ore saturation')
assert.strictEqual(r.evicted.length, 1)
assert.ok(r.evicted[0].name.endsWith('_ore'), 'evicted fact is a duplicate ore')
// several logs recorded over a day all survive alongside ores
r = placeRetentionDecision([...ores, ...[0, 1, 2, 3].map(i => mk('oak_log', 900 + i))], 200, now)
assert.strictEqual(r.kept.filter(e => e.name === 'oak_log').length, 4, 'multiple log facts retained')
// within a name, fresher facts are kept first
r = placeRetentionDecision([mk('coal_ore', 1, 6 * 86400000), mk('coal_ore', 2, 0), mk('oak_log', 3, 0)], 2, now)
assert.ok(r.kept.some(e => e.x === 2), 'fresh coal kept')
assert.ok(r.kept.some(e => e.name === 'oak_log'), 'diverse log kept over stale duplicate')
// under cap: nothing evicted
r = placeRetentionDecision([mk('oak_log', 1), mk('coal_ore', 2)], 200, now)
assert.strictEqual(r.kept.length, 2); assert.strictEqual(r.evicted.length, 0)
// wiring: recordPlaceMemory eviction goes through the decision
const _rs = src.indexOf('function recordPlaceMemory'); const rec = src.slice(_rs, src.indexOf('// INFO_DECISION_V1', _rs))
assert.ok(rec.includes('placeRetentionDecision(list, 200'))
console.log('test-audit0125-place-retention PASS')
