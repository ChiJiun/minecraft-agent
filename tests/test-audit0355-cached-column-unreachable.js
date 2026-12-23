// AUDIT0355_CACHED_COLUMN_UNREACHABLE_V1 replay: 2026-12-24 03:55 Taipei.
// Exact-voxel unreachable marks reselected the next log voxel of the same
// tree column repeatedly: oak (18,78,848)->(18,79,848)->(19,79,849)->
// (18,80,848) in ~32s, birch (-54,75,947)->(-54,76,947)->(-55,77,942)
// at d88-118, zero logs, food 3. Column/approach evidence must price
// neighbouring same-family facts down continuously; a candidate that no
// longer beats live-scan/explore fallback is not travelled for.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT0355_CACHED_COLUMN_UNREACHABLE_V1'), 'marker')
const a = src.indexOf('function infoFactValue'); const b = src.indexOf('function cachedPlaces', a)
assert.ok(a > 0 && b > a); eval(src.slice(a, b))
const now = 1000000000000
// Birch replay: bot near (15,67,851), column at (-54,75..77,947) d~118,
// one voxel freshly marked unreachable after a failed trek.
const birch = [75, 76, 77].map(y => ({ name: 'birch_log', x: -54, y, z: 947, seenAt: now }))
const pos = { x: 15, y: 67, z: 851 }
const noMark = cachedPlaceDecision(birch, ['birch_log'], pos, { now, maxDist: 160 })
assert.ok(noMark.best, 'fresh far tree still travelled for before any failure evidence: ' + JSON.stringify(noMark))
const marked = cachedPlaceDecision(birch, ['birch_log'], pos, { now, maxDist: 160, unreachable: [{ name: 'birch_log', x: -54, y: 75, z: 947, seenAt: now }] })
assert.strictEqual(marked.best, null, 'same column neighbours priced below fallback, not reselected: ' + JSON.stringify(marked))
// Oak replay: nearby column marked, a different tree farther away wins.
const oaks = [
  { name: 'oak_log', x: 18, y: 78, z: 848, seenAt: now },
  { name: 'oak_log', x: 18, y: 79, z: 848, seenAt: now },
  { name: 'oak_log', x: 19, y: 79, z: 849, seenAt: now },
  { name: 'oak_log', x: -8, y: 70, z: 852, seenAt: now }
]
const oakDec = cachedPlaceDecision(oaks, ['oak_log'], { x: -4, y: 67, z: 837 }, { now, maxDist: 160, unreachable: [{ name: 'oak_log', x: 18, y: 78, z: 848, seenAt: now }] })
assert.ok(oakDec.best && oakDec.best.x === -8, 'rotates to another tree instead of same column: ' + JSON.stringify(oakDec))
// Evidence decays with mark age and with distance from the mark.
const aged = cachedPlaceDecision(birch, ['birch_log'], pos, { now, maxDist: 160, unreachable: [{ name: 'birch_log', x: -54, y: 75, z: 947, seenAt: now - 890000 }] })
assert.ok(aged.best, 'near-expired mark releases the column: ' + JSON.stringify(aged))
const farMark = cachedPlaceDecision(birch, ['birch_log'], pos, { now, maxDist: 160, unreachable: [{ name: 'birch_log', x: -34, y: 75, z: 947, seenAt: now }] })
assert.ok(farMark.best, 'mark 20 blocks away barely prices this tree: ' + JSON.stringify(farMark))
// Other fact families keep exact-voxel exclusion only: a log mark does
// not price down a crafting table beside it, exact table mark excludes.
const table = [{ name: 'crafting_table', x: 10, y: 64, z: 0, seenAt: now }]
const tPos = { x: 0, y: 64, z: 0 }
assert.ok(cachedPlaceDecision(table, ['crafting_table'], tPos, { now, unreachable: [{ name: 'oak_log', x: 10, y: 65, z: 0, seenAt: now }] }).best, 'log column mark does not block table')
assert.strictEqual(cachedPlaceDecision(table, ['crafting_table'], tPos, { now, unreachable: [{ name: 'crafting_table', x: 10, y: 64, z: 0, seenAt: now }] }).best, null, 'exact mark still excludes')
console.log('test-audit0355-cached-column-unreachable PASS', JSON.stringify({ noMark: noMark.best.score, markedTop: marked.ranked[0], oakBest: oakDec.best }))
