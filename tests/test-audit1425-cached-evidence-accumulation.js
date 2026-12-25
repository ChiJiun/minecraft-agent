// AUDIT1425_CACHED_EVIDENCE_ACCUMULATION_V1 replay: 2026-12-25 14:25 Taipei.
// Unreachable evidence took max() over marks: oak marks (18,78,848)
// 06:16:35Z and (19,79,849) 06:17:13Z, yet (18,79,848) reselected
// 06:21:20Z at score 1.7 after linear decay; zero logs all daylight,
// hp20->15 food7->3. Repeated failed approaches must accumulate.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1425_CACHED_EVIDENCE_ACCUMULATION_V1'), 'marker')
const a = src.indexOf('function infoFactValue'); const b = src.indexOf('function cachedPlaces', a)
assert.ok(a > 0 && b > a); eval(src.slice(a, b))
const now = 1000000000000
const candLog = [{ name: 'oak_log', x: 18, y: 79, z: 848, seenAt: now }]
const pos = { x: 12.6, y: 70, z: 844.7 } // 06:16:45Z periodic pos near column
const marks = [
  { name: 'oak_log', x: 18, y: 78, z: 848, seenAt: now - 285000 },
  { name: 'oak_log', x: 19, y: 79, z: 849, seenAt: now - 247000 }
]
const two = cachedPlaceDecision(candLog, ['oak_log'], pos, { now, maxDist: 160, unreachable: marks })
assert.strictEqual(two.best, null, 'two failed voxels price column below explore: ' + JSON.stringify(two))
// One aged mark alone still releases eventually (no permanent ban).
const oneAged = cachedPlaceDecision(candLog, ['oak_log'], pos, { now, maxDist: 160, unreachable: [{ name: 'oak_log', x: 18, y: 78, z: 848, seenAt: now - 890000 }] })
assert.ok(oneAged.best, 'near-expired single mark releases: ' + JSON.stringify(oneAged))
// A different tree away from the failed column still wins.
const withAlt = cachedPlaceDecision([...candLog, { name: 'oak_log', x: -8, y: 70, z: 852, seenAt: now }], ['oak_log'], pos, { now, maxDist: 160, unreachable: marks })
assert.ok(withAlt.best && withAlt.best.x === -8, 'rotates to other tree: ' + JSON.stringify(withAlt))
// No marks: fresh cached log still travelled for.
assert.ok(cachedPlaceDecision(candLog, ['oak_log'], pos, { now, maxDist: 160 }).best, 'no evidence, still travels')
console.log('test-audit1425-cached-evidence-accumulation PASS', JSON.stringify({ twoTop: two.ranked[0], alt: withAlt.best }))
