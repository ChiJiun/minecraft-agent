// AUDIT0225_CACHED_ARRIVAL_VERIFY_V1 replay: 2026-12-24 02:25 Taipei.
// Cached oak_log (18,78,848) 7 above bot (18.5,71,847.5) hp10/food7 night:
// gotoNear failed, leftover dist 7 <= old 16 cutoff counted as arrived,
// live scan filters logs above bot.y+5, cache re-asked forever, gatherWood
// frozen 512s+ with zero log gain and no failure evidence.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
const seg = src.slice(src.indexOf('function cachedPlaceArrivalDecision'), src.indexOf('async function gotoCachedPlace'))
const { cachedPlaceArrivalDecision } = new Function(seg + ';return {cachedPlaceArrivalDecision}')()
// audit0225 replay: dist7 dy+7 goto failed -> not arrived, mark unreachable
let r = cachedPlaceArrivalDecision({ ok: false, dist: 7.02, dy: 7, near: 3 })
assert.strictEqual(r.arrived, false, r.reason)
assert.strictEqual(r.markUnreachable, true, r.reason)
// goto claiming ok but still beyond reach is not arrival either
r = cachedPlaceArrivalDecision({ ok: true, dist: 7.02, dy: 7, near: 3 })
assert.strictEqual(r.arrived, false, r.reason)
// within block reach: usable even if gotoNear(3) narrowly failed
r = cachedPlaceArrivalDecision({ ok: false, dist: 4.2, dy: 1, near: 3 })
assert.strictEqual(r.arrived, true, r.reason)
assert.strictEqual(r.markUnreachable, false, r.reason)
// crafting-table caller tolerates 5
r = cachedPlaceArrivalDecision({ ok: false, dist: 4.9, dy: 0, near: 3, usableDist: 5 })
assert.strictEqual(r.arrived, true, r.reason)
r = cachedPlaceArrivalDecision({ ok: false, dist: 5.4, dy: 0, near: 3, usableDist: 5 })
assert.strictEqual(r.arrived, false, r.reason)
// far leftover still unreachable (old behaviour preserved)
r = cachedPlaceArrivalDecision({ ok: false, dist: 25, dy: 2, near: 3 })
assert.strictEqual(r.markUnreachable, true, r.reason)
// wiring: gotoCachedPlace verifies arrival, table passes usableDist,
// gatherWood counts zero-gain cached repeats as failure evidence
assert.ok(src.includes('cachedPlaceArrivalDecision({ ok, dist: here'))
assert.ok(!src.includes('if (!ok && here > 16)'), 'old 16-block arrival cutoff must be gone')
assert.ok(src.includes("usableDist: 5, label: 'ensureTable cannot craft'"))
assert.ok(src.includes('same cached tree'))
console.log('test-audit0225-cached-arrival PASS')
