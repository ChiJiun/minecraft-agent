// ACTION_INFO_CACHE_V1: completed actions upsert one effect per domain into
// the info temp store; repeats replace/aggregate, never stack history.
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const bot = fs.readFileSync(path.join(__dirname, '..', 'src', 'bot', 'bot.js'), 'utf8')

for (const s of ['ACTION_INFO_CACHE_V1', 'ACTION_INFO_POLICY', 'ACTION_INFO_TASK_KEY',
  'upsertActionEffect', 'pruneActionInfo', 'invalidateActionInfo',
  'recordActionInfo', 'actionInfoSummary', 'recentEffects',
  "if (verified) recordActionInfo(name, _delta.text, _delta.gained)"]) {
  assert(bot.includes(s), 'missing ' + s)
}
// frequent micro-actions are deliberately not cached (churn)
assert(!/placeTorch: '/.test(bot.split('ACTION_INFO_TASK_KEY')[1].split('}')[0]), 'placeTorch must not be cached')

// Extract the pure functions and exercise them.
const start = bot.indexOf('const ACTION_INFO_POLICY')
const end = bot.indexOf('function _actionPos')
assert(start > 0 && end > start, 'pure block not found')
const pure = bot.slice(start, end)
const api = new Function(pure + '; return { ACTION_INFO_POLICY, ACTION_INFO_TASK_KEY, actionInfoKeyForTask, pruneActionInfo, upsertActionEffect, invalidateActionInfo }')()
const { actionInfoKeyForTask, pruneActionInfo, upsertActionEffect, invalidateActionInfo } = api

assert.strictEqual(actionInfoKeyForTask('cookFood'), 'food')
assert.strictEqual(actionInfoKeyForTask('chestStore'), 'storage')
assert.strictEqual(actionInfoKeyForTask('placeTorch'), null)
assert.strictEqual(actionInfoKeyForTask('unknownTask'), null)

const t0 = 1700000000000
let store = null
// first completion writes the domain entry
let r = upsertActionEffect(store, 'food', { task: 'cookFood', pos: { x: 1, y: 64, z: 2 }, delta: 'cooked_beef+3', gained: 3, facts: { carryCooked: 3, secure: false } }, t0)
assert.strictEqual(r.changed, true); store = r.store
assert.strictEqual(Object.keys(store.effects).length, 1)
assert.strictEqual(store.effects.food.count, 1)
// repeat with new facts REPLACES the same key (no stacking), aggregates count
r = upsertActionEffect(store, 'food', { task: 'collectFood', delta: 'cooked_beef+2', gained: 2, facts: { carryCooked: 5, secure: true } }, t0 + 60000)
assert.strictEqual(r.changed, true); store = r.store
assert.strictEqual(Object.keys(store.effects).length, 1, 'same domain must not stack')
assert.strictEqual(store.effects.food.task, 'collectFood')
assert.strictEqual(store.effects.food.facts.carryCooked, 5)
assert.strictEqual(store.effects.food.count, 2)
assert.strictEqual(store.effects.food.totalGained, 5)
// identical repeat within 10 min dedupes: no material change / no flush
r = upsertActionEffect(store, 'food', { task: 'collectFood', delta: '', gained: 0, facts: { carryCooked: 5, secure: true } }, t0 + 120000)
assert.strictEqual(r.changed, false); assert.strictEqual(r.deduped, true); store = r.store
assert.strictEqual(store.effects.food.count, 3)
// different domain coexists, still bounded
r = upsertActionEffect(store, 'storage', { task: 'chestStore', facts: { excess: 0 } }, t0 + 180000)
store = r.store
assert.strictEqual(Object.keys(store.effects).length, 2)
// exploration buckets merge LRU, capped at 24, newest first, deduped
for (let i = 0; i < 30; i++) {
  r = upsertActionEffect(store, 'exploration', { task: 'explore', facts: { buckets: [[i, 0]] } }, t0 + 240000 + i * 1000)
  store = r.store
}
assert.strictEqual(store.effects.exploration.facts.buckets.length, 24)
assert.deepStrictEqual(store.effects.exploration.facts.buckets[0], [29, 0])
r = upsertActionEffect(store, 'exploration', { task: 'explore', facts: { buckets: [[29, 0]] } }, t0 + 300000)
store = r.store
assert.strictEqual(store.effects.exploration.facts.buckets.length, 24, 'bucket dedupe')
// TTL expiry drops stale domains (food 6h), keeps longer-lived storage (24h)
const pruned = pruneActionInfo(store, t0 + 7 * 3600000)
assert(!pruned.effects.food, 'food effect must expire after TTL')
assert(pruned.effects.storage, 'storage effect still within TTL')
// death invalidates volatile carry-bound domains, keeps world facts
let s2 = null
for (const [k, task] of [['food', 'cookFood'], ['gear', 'craftIronGear'], ['inventory', 'organizeInventory'], ['base', 'starterBase'], ['farm', 'farmStart'], ['storage', 'chestStore'], ['shelter', 'nightShelter']]) {
  s2 = upsertActionEffect(s2, k, { task, facts: { ok: true } }, t0).store
}
s2 = invalidateActionInfo(s2, 'death', t0 + 1000)
assert(!s2.effects.food && !s2.effects.gear && !s2.effects.inventory, 'volatile domains cleared on death')
assert(s2.effects.base && s2.effects.farm && s2.effects.storage && s2.effects.shelter, 'world domains survive death')
// unknown domain / malformed store never throws and stores nothing
assert.strictEqual(upsertActionEffect(null, 'nope', { facts: {} }, t0).changed, false)
assert.deepStrictEqual(pruneActionInfo({ effects: { food: { at: 'x' }, bogus: { at: t0 } } }, t0).effects, {})
assert.deepStrictEqual(pruneActionInfo(null, t0).effects, {})

console.log('test-action-info-cache PASS')
