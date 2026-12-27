// AUDIT1425_RETRIEVE_FAIL_FALLBACK_V1 (2026-12-27 14:25 Taipei audit):
// 06:18:51Z retrieve:stone_pickaxe 16.48 > craft:wooden_pickaxe 12.27 >
// defer 5.04; retrieve dispatch returned in 1s with no target gain and
// entered same-item cooling, yet 06:19:22/06:21:30/06:22:53 craftChain
// policy-deferred as a whole -- the cooling retrieve kept its full score
// and the feasible next-best craft (planks10+stick8 in hand) never ran,
// ~4min of daylight standing still. 06:22:37 retrieve "verified" counted
// chest+1 (unrelated craft) as stone_pickaxe success. Failed chest trips
// now reprice every retrieve continuously (count/age/distance/danger),
// a cooling winner falls through to feasible craft>defer, and verified
// only counts target/equivalent-tier gains.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1425_RETRIEVE_FAIL_FALLBACK_V1'), 'marker')
assert.ok(src.includes('AUDIT1555_RETRIEVE_DISPATCH_V1'), 'superset AUDIT1555 kept')
function extract (name, next) {
  const m = src.match(new RegExp('function ' + name + '[\\s\\S]*?\\n}\\n(?=' + next + ')'))
  assert(m, name + ' present'); return m[0]
}
eval(extract('craftToolDecision', '// AUDIT1425_RETRIEVE_FAIL_FALLBACK_V1'))
eval(src.match(/const _RETRIEVE_TIER_ORDER[\s\S]*?\n}\n\/\/ AUDIT1555/)[0].replace(/\n\/\/ AUDIT1555$/, ''))
// retrieveFailurePenalty + retrieveVerifiedDecision sit between the two
eval(src.match(/function retrieveFailurePenalty[\s\S]*?\n}\n\/\/ AUDIT1425 retrieve verification/)[0].replace(/\n\/\/ AUDIT1425 retrieve verification$/, ''))
eval(extract('retrieveDispatchDecision', 'function liveCraftToolDecision'))

// Incident-shaped candidates: no pickaxe, planks10+stick8 in hand, chest
// 25 blocks holds stone+wooden pickaxe, enderman-close danger, hunger 6.
const cands = [
  { id: 'stone_pickaxe', name: 'stone_pickaxe', category: 'pickaxe', valueBonus: 2, unlockValue: 2, useSoon: 6, cost: { cobble: 3, sticks: 2 }, feasible: false, owned: 0, categoryOwned: 0 },
  { id: 'wooden_pickaxe', name: 'wooden_pickaxe', category: 'pickaxe', unlockValue: 1, useSoon: 6, cost: { planks: 3, sticks: 2 }, feasible: true, owned: 0, categoryOwned: 0 }
]
const ctx = { surplus: { cobble: 0, planks: 10, sticks: 8 }, danger: 5.54, hunger: 6, hp: 16, chestHas: { stone_pickaxe: 25, wooden_pickaxe: 25 } }

// Counterexample first: no failure evidence -> retrieve wins undiscounted
// and dispatch decision says dispatch (original AUDIT1555 behavior).
const fresh = craftToolDecision(cands, ctx)
assert.strictEqual(fresh.best.id, 'retrieve:stone_pickaxe', 'no evidence: retrieve best ' + fresh.reason)
assert.ok(fresh.best.score > 16 && fresh.best.score < 17.2, 'incident retrieve ~16.48: ' + fresh.best.score)
const freshCraft = fresh.crafts.find(c => c.id === 'wooden_pickaxe')
assert.ok(freshCraft.score > 11.8 && freshCraft.score < 13.2, 'incident craft ~12.27: ' + freshCraft.score)
assert.ok(Math.abs(fresh.deferScore - 5.04) < 0.1, 'incident defer ~5.04: ' + fresh.deferScore)
assert.strictEqual(freshCraft.shouldCraft, false, 'dispatchable retrieve still suppresses craft')
assert.strictEqual(retrieveDispatchDecision({ bestId: fresh.best.id, task: 'chestStore', name: 'stone_pickaxe', now: 1000000, lastAttemptAt: 0, lastItem: null }).dispatch, true, 'dispatchable retrieve dispatches')

// Incident: retrieve just failed without target gain, cooling (31s ago,
// as at 06:19:22) -> repriced below craft; feasible craft executes.
const cooling = craftToolDecision(cands, { ...ctx, retrieveEvidence: { failCount: 1, ageMs: 31000 } })
const coolCraft = cooling.crafts.find(c => c.id === 'wooden_pickaxe')
assert.strictEqual(cooling.best.id, 'craft:wooden_pickaxe', 'cooling: craft best ' + cooling.reason)
assert.strictEqual(coolCraft.shouldCraft, true, 'cooling: craft executes')
assert.ok(coolCraft.score > cooling.deferScore, 'craft > defer')
assert.strictEqual(retrieveDispatchDecision({ bestId: 'retrieve:stone_pickaxe', task: 'chestStore', name: 'stone_pickaxe', now: 1031000, lastAttemptAt: 1000000, lastItem: 'stone_pickaxe' }).dispatch, false, 'cooling blocks re-dispatch')
// Still true late in cooling (159s, as at 06:21:30): craft stays executable.
const late = craftToolDecision(cands, { ...ctx, retrieveEvidence: { failCount: 1, ageMs: 159000 } })
assert.strictEqual(late.crafts.find(c => c.id === 'wooden_pickaxe').shouldCraft, true, 'late cooling: craft still executes ' + late.reason)
// Repeated failures deepen the discount; stale evidence fades to ~0.
const twice = craftToolDecision(cands, { ...ctx, retrieveEvidence: { failCount: 2, ageMs: 31000 } })
assert.ok(twice.options.find(o => o.id === 'retrieve:stone_pickaxe').score < cooling.options.find(o => o.id === 'retrieve:stone_pickaxe').score, 'more failures, deeper discount')
assert.ok(retrieveFailurePenalty({ failCount: 1, ageMs: 3600000, distance: 25, danger: 5.54 }) < 0.05, 'stale evidence fades')
assert.strictEqual(retrieveFailurePenalty({ failCount: 0, ageMs: 0, distance: 25, danger: 9 }), 0, 'no failure, no penalty')
assert.ok(retrieveFailurePenalty({ failCount: 1, ageMs: 30000, distance: 60, danger: 5 }) > retrieveFailurePenalty({ failCount: 1, ageMs: 30000, distance: 5, danger: 5 }), 'distance continuous')
assert.ok(retrieveFailurePenalty({ failCount: 1, ageMs: 30000, distance: 25, danger: 9 }) > retrieveFailurePenalty({ failCount: 1, ageMs: 30000, distance: 25, danger: 0 }), 'danger continuous')

// craft <= defer stays deferred even while retrieve is cooling.
const dire = craftToolDecision(cands, { ...ctx, danger: 10, hunger: 0, retrieveEvidence: { failCount: 1, ageMs: 31000 } })
assert.ok(dire.crafts.every(c => !c.shouldCraft), 'craft<=defer: nothing crafts ' + dire.reason)
assert.ok(dire.crafts[0].score <= dire.deferScore, 'dire craft below defer')

// Verified only on target/equivalent gain (06:22:37 chest+1 counterexample).
assert.strictEqual(retrieveVerifiedDecision({ target: 'stone_pickaxe', before: { oak_planks: 10 }, after: { oak_planks: 2, chest: 1 } }).verified, false, 'chest+1 does not verify stone_pickaxe')
assert.strictEqual(retrieveVerifiedDecision({ target: 'stone_pickaxe', before: {}, after: { oak_boat: 1 } }).verified, false, 'boat+1 does not verify')
assert.strictEqual(retrieveVerifiedDecision({ target: 'stone_pickaxe', before: {}, after: { wooden_pickaxe: 1 } }).verified, false, 'lower tier does not verify')
assert.strictEqual(retrieveVerifiedDecision({ target: 'stone_pickaxe', before: {}, after: { stone_pickaxe: 1 } }).verified, true, 'target verifies')
assert.strictEqual(retrieveVerifiedDecision({ target: 'stone_pickaxe', before: {}, after: { iron_pickaxe: 1 } }).verified, true, 'higher tier verifies')
assert.strictEqual(retrieveVerifiedDecision({ target: 'chest', before: {}, after: { chest: 1 } }).verified, true, 'chest target verifies on chest')
assert.strictEqual(retrieveVerifiedDecision({ target: 'oak_boat', before: {}, after: { birch_boat: 1 } }).verified, true, 'boat variant verifies')

// Wiring: evidence recorded on no-target-gain, cleared on verified,
// fed into live decision, cooling fallback in ensureBasics.
for (const needle of ['__retrieveFailEvidence = { at: Date.now()', 'delete globalThis.__retrieveFailEvidence',
  'retrieveEvidence: (() => { const e = globalThis.__retrieveFailEvidence',
  'AUDIT1425 retrieve cooling (', 'retrieveVerifiedDecision({ target: _ret.name']) {
  assert.ok(src.includes(needle), 'wiring: ' + needle)
}
assert.ok(!src.includes('AUDIT1555 retrieve verified, gear now carried'), 'old gear-total verified removed')
console.log('test-audit1425-retrieve-fail-fallback PASS', JSON.stringify({ fresh: fresh.reason, cooling: cooling.reason }))
