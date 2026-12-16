// DISCARD_ROADSIDE_V1: roadside site scoring + no-pickup zone
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('DISCARD_ROADSIDE_V1'))
assert((src.match(/!isDiscardedDrop\(e\)/g) || []).length >= 3, 'collectDrops/opportunistic/parallel all skip discarded drops')
assert(src.includes('recordDiscardZone(landing, droppedItems)'))
assert(src.includes('leave discard site'))
const a = src.indexOf('const DISCARD_ZONE_TTL_MS')
const b = src.indexOf('function findRoadsideDiscardSite', a)
assert(a > 0 && b > a)
const bot = {}; const memory = {}; const saveMemory = () => {}
eval(src.slice(a, b))
// yaw=0 faces -z: front offset (0,-6) must score far below side (6,0) and back (0,6)
const front = discardOffsetScore(0, -6, 0, 20)
const side = discardOffsetScore(6, 0, 0, 20)
const back = discardOffsetScore(0, 6, 0, 20)
assert(side > front + 8, `side ${side} vs front ${front}`)
assert(back > front + 8, `back ${back} vs front ${front}`)
// near base/chest anchor heavily penalized
assert(discardOffsetScore(6, 0, 0, 2) < discardOffsetScore(6, 0, 0, 20) - 20)
// zone blocks matching junk within 4, not other items, expires after TTL
const now = 1000000
const zones = [{ x: 10, y: 64, z: 10, items: { cobblestone: 64, rotten_flesh: 3 }, at: now }]
assert(isDiscardedDropAt({ x: 12, y: 64, z: 11 }, 'cobblestone', zones, now + 60000))
assert(!isDiscardedDropAt({ x: 12, y: 64, z: 11 }, 'diamond', zones, now + 60000), 'valuable drop near zone not blocked')
assert(!isDiscardedDropAt({ x: 30, y: 64, z: 10 }, 'cobblestone', zones, now + 60000), 'far cobble (fresh mining drop) not blocked')
assert(!isDiscardedDropAt({ x: 10, y: 64, z: 10 }, 'cobblestone', zones, now + 360001), 'expired zone (item despawned) no longer blocks')
assert(isDiscardedDropAt({ x: 11, y: 64, z: 10 }, null, zones, now + 60000), 'unknown-name drop on pile blocked')
assert(!isDiscardedDropAt({ x: 14, y: 64, z: 10 }, null, zones, now + 60000), 'unknown-name drop away from pile not blocked')
assert.strictEqual(pruneDiscardZones(zones, now + 360001).length, 0)
console.log('test-discard-roadside PASS')
