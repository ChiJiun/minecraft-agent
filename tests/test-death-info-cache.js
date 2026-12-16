// DEATH_INFO_CACHE_V1: info cache records last death position, cause and
// nearby state (one full entry replaced per death, compact recent<=5,
// drops/hazard decision scores computed dynamically, legacy backfill).
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const bot = fs.readFileSync(path.join(__dirname, '..', 'src', 'bot', 'bot.js'), 'utf8')

for (const s of ['DEATH_INFO_CACHE_V1', 'captureDeathInfo', 'markDeathRespawn',
  'markDeathDropsRetrieved', 'deathInfoSummary', 'deathInfoDecision',
  'upsertDeathInfo', 'pruneDeathInfo', 'freshDeathMessage',
  'captureDeathInfo(_isStrategy)', 'death: death || deathInfoSummary(now, null)',
  'Last death (info cache DEATH_INFO_CACHE_V1)']) {
  assert(bot.includes(s), 'missing ' + s)
}

// Extract pure functions (policy consts through deathInfoSummaryFrom).
const start = bot.indexOf('const DEATH_INFO_TTL_MS')
const end = bot.indexOf('function deathInfoSummary (')
assert(start > 0 && end > start, 'pure block not found')
const api = new Function(bot.slice(start, end) +
  '; return { DEATH_INFO_TTL_MS, DEATH_INFO_RECENT_MAX, pruneDeathInfo, upsertDeathInfo, deathInfoDecision, deathInfoSummaryFrom }')()
const { pruneDeathInfo, upsertDeathInfo, deathInfoDecision, deathInfoSummaryFrom } = api

const t0 = 1700000000000
const entry = (atMs, cause, extra = {}) => ({
  at: new Date(atMs).toISOString(), atMs, deaths: 108,
  pos: { x: -36.7, y: 61.2, z: 763.5 }, cause, detail: 'zombie',
  strategy: false, goal: 'Collect food', skill: 'collectFood',
  drops: { items: [{ name: 'iron_pickaxe', count: 1 }, { name: 'cooked_beef', count: 4 }], itemCount: 5, recoverBy: new Date(atMs + 300000).toISOString() },
  nearby: { hostiles: [{ name: 'zombie', dist: 2.8, pos: [-34, 61, 763] }], animals: [], npcs: [], enclosed: false, inWater: true, inLava: false, groundBlock: 'sand' },
  world: { isNight: true }, source: 'death-event', ...extra
})

// first death writes last + recent + cause count
let store = upsertDeathInfo(null, entry(t0, 'hostile'), t0)
assert.strictEqual(store.last.cause, 'hostile')
assert.strictEqual(store.recent.length, 1)
assert.strictEqual(store.causeCounts.hostile, 1)
// next death REPLACES last (no stacking), recent capped, counts aggregate
for (let i = 1; i <= 7; i++) store = upsertDeathInfo(store, entry(t0 + i * 60000, i % 2 ? 'drown' : 'fall'), t0 + i * 60000)
assert.strictEqual(store.last.cause, 'drown')
assert.strictEqual(store.recent.length, 5, 'recent capped at 5')
assert.strictEqual(store.causeCounts.hostile, 1)
assert.strictEqual(store.causeCounts.drown, 4)

// decision: fresh drops recoverable, distance/dy, hazard from nearby+nigh+water
const dec = deathInfoDecision(entry(t0, 'hostile'), t0 + 60000, { x: -36, y: 64, z: 760 })
assert.strictEqual(dec.ageSecs, 60)
assert.strictEqual(dec.dropsState, 'recoverable-window')
assert.strictEqual(dec.dropsExpireInSecs, 240)
assert(dec.dist >= 3 && dec.dist <= 5, 'dist computed ' + dec.dist)
assert.strictEqual(dec.dy, -3)
assert(dec.hazardScore > 5, 'close hostile+night+water hazard ' + dec.hazardScore)
assert(dec.recoveryScore >= 0 && dec.recoveryScore <= 10)
assert.strictEqual(dec.nearestHostileAtDeath.name, 'zombie')
// after 5 min drops expired, recovery 0; hazard decays over 24h
const old = deathInfoDecision(entry(t0, 'hostile'), t0 + 360000, null)
assert.strictEqual(old.dropsState, 'expired')
assert.strictEqual(old.recoveryScore, 0)
const dayLater = deathInfoDecision(entry(t0, 'hostile'), t0 + 86400000, null)
assert.strictEqual(dayLater.hazardScore, 0, 'hazard decays to 0 in 24h')
// strategy death: stored, not dropped
assert.strictEqual(deathInfoDecision(entry(t0, 'strategy', { strategy: true }), t0 + 1000, null).dropsState, 'stored-not-dropped')
// retrieved drops
assert.strictEqual(deathInfoDecision(entry(t0, 'hostile', { recovery: { retrievedAt: 'x' } }), t0 + 1000, null).dropsState, 'retrieved')

// TTL prune: >7d last/recent dropped
const pruned = pruneDeathInfo(store, t0 + 8 * 86400000)
assert.strictEqual(pruned.last, null)
assert.strictEqual(pruned.recent.length, 0)

// legacy backfill from lastDeath + deathReviews, nearby honestly null
const legacy = { at: new Date(t0).toISOString(), pos: { x: 1, y: 64, z: 2 }, goal: 'Mine', items: [{ name: 'torch', count: 3 }], recoverBy: new Date(t0 + 300000).toISOString() }
const reviews = [{ at: new Date(t0 + 1000).toISOString(), deaths: 107, cause: 'hostile', detail: 'skeleton', skill: 'staircaseMine' }]
const sum = deathInfoSummaryFrom(null, legacy, reviews, t0 + 60000, { x: 1, y: 64, z: 2 })
assert.strictEqual(sum.last.source, 'legacy-backfill')
assert.strictEqual(sum.last.cause, 'hostile')
assert.strictEqual(sum.last.detail, 'skeleton')
assert.strictEqual(sum.last.nearby, null)
assert.strictEqual(sum.last.decision.confidence, 0.4)
assert.strictEqual(sum.last.drops.itemCount, 3)
// stored entry wins over legacy; empty inputs safe
assert.strictEqual(deathInfoSummaryFrom(store, legacy, reviews, t0 + 420000, null).last.cause, 'drown')
assert.strictEqual(deathInfoSummaryFrom(null, null, null, t0, null).last, null)
assert.deepStrictEqual(pruneDeathInfo(null, t0), { version: 1, last: null, recent: [], causeCounts: {} })

console.log('test-death-info-cache PASS')
