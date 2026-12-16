// INFO_DECISION_V1: cache completeness audit - value-aware retention and
// scored cached-place lookup wired into local decisions (not write-only).
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('INFO_DECISION_V1'))
// retention: value x freshness eviction, not FIFO splice
assert(src.includes('infoFactValue(e.name || e.what)'), 'retention keeps by value')
assert(!src.includes('list.splice(0, list.length - 200)'), 'FIFO eviction removed')
// wiring: gatherWood cached logs before blind explore; ensureTable cached table
assert(src.includes("gotoCachedPlace('resources', LOGS"), 'gatherLogs consults cached logs')
assert(src.includes("gotoCachedPlace('workstations', ['crafting_table']"), 'ensureTable consults cached table')
assert(src.includes('forgetPlaceMemory(b.name, target)'), 'verify-on-arrival forgets stale fact')
assert(src.includes("recordPlaceMemory('unreachable', b.name, target)"), 'unreachable cached point marked')
// self completeness
for (const k of ['enclosed:', 'inWater:', 'freeSlots:', 'effects:', 'pendingFurnace:', 'discardZones:']) assert(src.includes(k), 'self carries ' + k)
const a = src.indexOf('function infoFactValue'); const b = src.indexOf('function cachedPlaces', a)
assert(a > 0 && b > a); eval(src.slice(a, b))
assert(infoFactValue('diamond_ore') > infoFactValue('oak_log'))
assert(infoFactValue('oak_log') > infoFactValue('sand'))
assert(infoFactValue('cow') > infoFactValue('bat'))
const now = 1000000000000; const pos = { x: 0, y: 64, z: 0 }
const entries = [
  { name: 'sand', x: 5, y: 64, z: 0, seenAt: now },
  { name: 'oak_log', x: 60, y: 64, z: 0, seenAt: now },
  { name: 'oak_log', x: 30, y: 90, z: 0, seenAt: now },
  { name: 'oak_log', x: 20, y: 64, z: 0, seenAt: now - 20 * 86400000 }
]
const dec = cachedPlaceDecision(entries, ['oak_log'], pos, { now, ttlMs: 7 * 86400000, maxDist: 160 })
assert(dec.best && dec.best.x === 60, 'fresh reachable log beats cliff log and expired log: ' + JSON.stringify(dec))
const blocked = cachedPlaceDecision(entries, ['oak_log'], pos, { now, ttlMs: 7 * 86400000, unreachable: [{ x: 60, y: 64, z: 0, seenAt: now }] })
assert(!blocked.best || blocked.best.x !== 60, 'unreachable mark excludes point')
const stale = cachedPlaceDecision([{ name: 'crafting_table', x: 40, y: 64, z: 0, seenAt: now - 40 * 86400000 }], ['crafting_table'], pos, { now, ttlMs: 30 * 86400000 })
assert(stale.best && stale.best.confidence < 0.5, 'stale workstation discounted, not blindly trusted')
console.log('test-info-decision PASS best=' + dec.best.name + '@' + dec.best.x + ' score=' + dec.best.score)
