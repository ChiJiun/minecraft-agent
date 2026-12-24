// GAME_AWARENESS tests: world model, threat model, feasibility, rulebook,
// context experience, goal scorer, situation brief. Each block reproduces a
// recorded death or failure pattern with a synthetic fixture (no live world).
'use strict'
const assert = require('assert')
const { createWorldModel, probeTerrain } = require('../src/bot/runtime/world-model.js')
const { assessThreat, canAfford, hpTrend } = require('../src/bot/runtime/threat-model.js')
const { createFeasibility } = require('../src/bot/runtime/feasibility.js')
const { createRulebook } = require('../src/bot/runtime/rulebook.js')
const { createExperience, contextOf } = require('../src/bot/runtime/experience.js')
const { scoreGoals, chooseGoal } = require('../src/bot/runtime/goal-scorer.js')
const { buildBrief } = require('../src/bot/runtime/situation-brief.js')

let passed = 0
const t = (name, fn) => { fn(); passed++; console.log('ok -', name) }
const T0 = 1_000_000_000

// ---------- world model ----------
t('world model remembers a herd after it leaves view (collectFood ~0%)', () => {
  const wm = createWorldModel()
  wm.observe({ now: T0, pos: [0, 64, 0], entities: [{ name: 'cow', pos: [40, 64, 10] }, { name: 'cow', pos: [42, 64, 12] }, { name: 'cow', pos: [41, 64, 9] }] })
  // walk away 30 blocks; herd out of view
  wm.observe({ now: T0 + 60_000, pos: [-30, 64, 0], entities: [] })
  const n = wm.nearestKnown(["cow", "pig"], [-30, 64, 0], T0 + 90_000)
  assert.ok(n.length && n[0].what === 'cow' && n[0].count === 3, 'herd recalled')
  // too stale after an hour: animals wander
  assert.strictEqual(wm.nearestKnown("cow", [-30, 64, 0], T0 + 3600_000).length, 0, 'old sighting dropped')
})

t('world model marks a region empty when seen without animals', () => {
  const wm = createWorldModel()
  wm.observe({ now: T0, pos: [0, 64, 0], entities: [{ name: 'pig', pos: [5, 64, 5] }] })
  wm.observe({ now: T0 + 40_000, pos: [6, 64, 6], entities: [] })
  assert.strictEqual(wm.nearestKnown('pig', [0, 64, 0], T0 + 41_000).length, 0)
})

t('death spot and hazards push direction choice away (#43 #49 repeated area)', () => {
  const wm = createWorldModel()
  wm.recordDeath([12, 64, 0], 'drowned', T0)
  wm.addHazard('water_column', [10, 60, 2], T0, 'depth 9')
  const dirs = wm.directionScores([0, 64, 0], T0 + 1000)
  assert.ok(dirs[0].vec[0] <= 0.01, 'best direction is not +x toward the death spot')
  const east = dirs.find(d => d.dir === 0)
  assert.ok(east.score > dirs[0].score && east.why.includes('death'))
  assert.ok(wm.hazardAt([12, 64, 0], T0 + 1000).score >= 8)
})

t('threat vector steers dawn exit away from several mobs (#63)', () => {
  const wm = createWorldModel()
  const th = assessThreat({ self: { pos: [0, 64, 0], hp: 20 }, hostiles: [{ name: 'spider', pos: [0, 64, 6] }, { name: 'zombie', pos: [2, 64, 8] }, { name: 'skeleton', pos: [-3, 64, 10], los: true }], now: T0 })
  assert.ok(th.threatVec && th.threatVec[1] > 0.8, 'threat is to +z')
  const best = wm.directionScores([0, 64, 0], T0, { threatVec: th.threatVec })[0]
  assert.ok(best.vec[1] <= 0, 'leaves away from +z, not toward the nearest single mob')
})

t('unreachable targets are skipped for 15 minutes', () => {
  const wm = createWorldModel()
  wm.observe({ now: T0, pos: [0, 64, 0], entities: [{ name: 'sheep', pos: [20, 64, 0] }, { name: 'sheep', pos: [-30, 64, 0] }] })
  wm.recordUnreachable([20, 64, 0], 'sheep', T0)
  const n = wm.nearestKnown('sheep', [0, 64, 0], T0 + 1000)
  assert.ok(n.length === 1 && n[0].pos[0] === -30)
  assert.ok(wm.nearestKnown('sheep', [0, 64, 0], T0 + 16 * 60_000).some(e => e.pos[0] === 20), 'retried after the ttl')
})

t('persisted model round-trips through JSON', () => {
  const wm = createWorldModel()
  wm.observe({ now: T0, pos: [0, 64, 0], blocks: { oak_log: [[3, 64, 3]], iron_ore: [[5, 20, 5]] } })
  const wm2 = createWorldModel(JSON.parse(JSON.stringify(wm.toJSON())))
  assert.strictEqual(wm2.nearestKnown('iron', [0, 64, 0], T0 + 1000)[0].pos[1], 20)
  assert.ok('log_nearby' in wm2.nearbyFacts([0, 64, 0], T0 + 1000), 'Plan4MC style X_nearby fact')
})

t('probeTerrain finds a cliff and a deep water column (#6 #66)', () => {
  // ground at y=63 for x<5, a 20-block drop beyond; water 10 deep at -z
  const blockAt = (x, y, z) => {
    if (z <= -5) return { name: y <= 63 && y >= 54 ? 'water' : y < 54 ? 'stone' : 'air' }
    if (x >= 5) return { name: y <= 43 ? 'stone' : 'air' }
    return { name: y <= 63 ? 'grass_block' : 'air' }
  }
  const hz = probeTerrain(blockAt, [0, 64, 0])
  const kinds = hz.map(h => h.kind)
  assert.ok(kinds.includes('cliff'), 'cliff: ' + JSON.stringify(kinds))
  assert.ok(kinds.includes('water_column') || kinds.includes('deep_water'), 'water: ' + JSON.stringify(kinds))
})

// ---------- threat model ----------
t('skeleton behind a wall is not reachable; with line of sight it is (#61)', () => {
  const self = { pos: [0, 64, 0], hp: 14 }
  const hidden = assessThreat({ self, hostiles: [{ name: 'skeleton', pos: [10, 64, 0], los: false }], now: T0 })
  const seen = assessThreat({ self, hostiles: [{ name: 'skeleton', pos: [10, 64, 0], los: true }], now: T0 })
  assert.strictEqual(hidden.rangedWithLos, 0)
  assert.strictEqual(seen.rangedWithLos, 1)
  assert.ok(seen.total > hidden.total * 2)
})

t('roof placing under fire is not affordable (#64: 18.75 s seal while shot)', () => {
  const samples = [{ t: T0 - 8000, hp: 14 }, { t: T0 - 6000, hp: 12 }, { t: T0 - 4000, hp: 10 }, { t: T0 - 2000, hp: 8 }, { t: T0, hp: 6 }]
  assert.ok(hpTrend(samples, T0).dps >= 0.9)
  const th = assessThreat({ self: { pos: [0, 64, 0], hp: 6 }, hostiles: [{ name: 'skeleton', pos: [8, 64, 0], los: true }], hpSamples: samples, now: T0 })
  assert.strictEqual(th.level, 'critical')
  assert.strictEqual(canAfford(th, 18.75).ok, false)
  assert.strictEqual(canAfford(th, 1).ok, true, 'one block is still ok')
})

t('enclosed with no reachable mob is safe; enclosed and losing hp is critical', () => {
  const zs = [{ name: 'zombie', pos: [2, 64, 0] }]
  assert.strictEqual(assessThreat({ self: { pos: [0, 64, 0], hp: 20, enclosed: true }, hostiles: zs, now: T0 }).level, 'caution')
  const s = [{ t: T0 - 4000, hp: 20 }, { t: T0, hp: 16 }]
  assert.strictEqual(assessThreat({ self: { pos: [0, 64, 0], hp: 16, enclosed: true }, hostiles: zs, hpSamples: s, now: T0 }).level, 'critical')
})

t('mob on a cliff 6 blocks up with no path is down-weighted (#57)', () => {
  const up = assessThreat({ self: { pos: [0, 64, 0], hp: 20 }, hostiles: [{ name: 'zombie', pos: [3, 70, 0], pathable: false }], now: T0 })
  assert.strictEqual(up.reachableCount, 0)
  assert.notStrictEqual(up.level, 'retreat')
})

// ---------- feasibility ----------
t('dusk check stops a long outdoor trip (late-dusk deaths)', () => {
  const f = createFeasibility()
  const c = f.check('getWoolBed', { secondsToSpawn: 60, distance: 80 })
  assert.strictEqual(c.ok, false)
  assert.ok(c.reasons.some(r => r.code === 'dusk'))
  assert.ok(f.check('getWoolBed', { secondsToSpawn: 600, distance: 20 }).ok)
})

t('oxygen check stops slow digging under water (#67)', () => {
  const f = createFeasibility()
  const c = f.check('mineStone', { inWater: true, oxygen: 6 })
  assert.strictEqual(c.alternative, 'survive_first')
  assert.ok(f.check('escapeWater', { inWater: true, oxygen: 2 }).ok, 'survival tasks always pass')
})

t('learned durations replace priors and rank candidates (DEPS horizon)', () => {
  const f = createFeasibility()
  for (const s of [30, 35, 40]) f.recordDuration('huntFood', s)
  assert.strictEqual(f.estimate('huntFood').seconds, 35)
  const r = f.rankCandidates([{ task: 'huntFood', distance: 90, value: 1 }, { task: 'huntFood', distance: 15, value: 1 }], { secondsToSpawn: 120 })
  assert.strictEqual(r[0].distance, 15)
})

t('low hp far target is flagged (#6 low-hp hill climb)', () => {
  const f = createFeasibility()
  assert.ok(f.check('explore', { hp: 5, distance: 40 }).reasons.some(r => r.code === 'low_hp_far'))
})

// ---------- rulebook ----------
t('rules block mining without a pickaxe and never block survival', () => {
  const rb = createRulebook()
  assert.strictEqual(rb.evaluate('mineIron', { hasPickaxe: false }).blocked.id, 'R1-no-pickaxe-no-mine')
  assert.strictEqual(rb.evaluate('mineIron', {}).blocked, null, 'unknown facts never block')
  assert.strictEqual(rb.evaluate('escapeWater', { inWater: true, hp: 3, threatLevel: 'critical' }).blocked, null)
})

t('known food nearby is flagged when exploring for food', () => {
  const rb = createRulebook()
  const r = rb.evaluate('explore', { goalIsFood: true, knownFoodDist: 40 })
  assert.strictEqual(r.blocked, null, 'warn only: the hunt itself walks to the remembered herd')
  assert.ok(r.warnings.some(w => w.instead === 'huntFood'))
})

t('a rule never blocks its own replacement task; bed and base are never blocked for dusk', () => {
  const rb = createRulebook()
  assert.strictEqual(rb.evaluate('cookFood', { rawFood: 0 }).blocked.instead, 'huntFood')
  assert.strictEqual(rb.evaluate('craftChain', { hasPickaxe: false }).blocked, null)
  const dusk = { secondsToSpawn: 60, hasShield: false, armorPieces: 0, feasible: false, feasibleReasons: ['dusk'] }
  assert.strictEqual(rb.evaluate('getWoolBed', dusk).blocked, null)
  assert.strictEqual(rb.evaluate('starterBase', dusk).blocked, null)
  assert.strictEqual(rb.evaluate('huntFood', dusk).blocked.instead, 'nightShelter')
})

t('critical threat blocks any task; ranged with LOS at low hp too (#61)', () => {
  const rb = createRulebook()
  assert.strictEqual(rb.evaluate('starterBase', { threatLevel: 'critical' }).blocked.instead, 'retreat')
  assert.strictEqual(rb.evaluate('gatherWood', { rangedWithLos: 1, hp: 10 }).blocked.id, 'K-combat-ranged-los')
})

t('rule feedback keeps WALL-E style precision', () => {
  const rb = createRulebook()
  const r = rb.evaluate('explore', { hazardHere: 9 })
  assert.ok(r.warnings.some(w => w.id === 'K-exploration-known-hazard'))
  rb.feedback(r.warnings.map(w => w.id), false)
  const rep = rb.report().find(x => x.id === 'K-exploration-known-hazard')
  assert.strictEqual(rep.precision, 1)
})

// ---------- context experience ----------
t('same food strategy failing twice in the same situation forces a change', () => {
  const ex = createExperience()
  const ctx = contextOf({ timeOfDay: 6000, y: 70, hp: 18, biome: 'plains', distance: 30 })
  ex.record('collectFood', ctx, { ok: false, failureClass: 'no_progress_timeout', strategy: 'hunt_visible', at: T0 })
  ex.record('collectFood', ctx, { ok: false, failureClass: 'no_progress_timeout', strategy: 'hunt_visible', at: T0 + 1000 })
  const a = ex.advise('collectFood', ctx, null, T0 + 2000)
  assert.strictEqual(a.mustChange, true)
  assert.notStrictEqual(a.strategy, 'hunt_visible')
  assert.ok(a.nextKinds.includes('other_region'))
})

t('success in a different situation does not mask failure here', () => {
  const ex = createExperience()
  const day = contextOf({ timeOfDay: 6000, y: 70, hp: 18, biome: 'plains' })
  const deep = contextOf({ timeOfDay: 6000, y: -20, hp: 5, biome: 'dripstone_caves' })
  for (let i = 0; i < 5; i++) ex.record('huntFood', day, { ok: true, strategy: 'hunt_visible', at: T0 + i })
  ex.record('huntFood', deep, { ok: false, failureClass: 'missing_precondition', strategy: 'hunt_visible', at: T0 + 10 })
  assert.strictEqual(ex.stats('huntFood', deep, T0 + 20).successRate, 0)
  assert.strictEqual(ex.stats('huntFood', day, T0 + 20).successRate, 1)
})

// ---------- goal scorer ----------
t('no food and no bed at dusk: food first, iron later', () => {
  const ranked = scoreGoals({ now: T0, food: 12, edible: 0, foodReserve: { carryCooked: 0 }, hasBed: false, secondsToSpawn: 200, ironGearDone: false, knownFoodDist: 20 })
  assert.strictEqual(ranked[0].goal, 'food')
  assert.ok(ranked.findIndex(g => g.goal === 'iron') > ranked.findIndex(g => g.goal === 'bed'))
})

t('iron ingots in hand make iron the top goal once food is secure', () => {
  const ranked = scoreGoals({ now: T0, food: 20, edible: 8, foodReserve: { carryCooked: 8, secure: true }, hasBed: true, ironIngots: 3, ironGearDone: false, openingComplete: true })
  assert.strictEqual(ranked[0].goal, 'iron')
})

t('a goal on cooldown or infeasible drops; hysteresis keeps the current goal', () => {
  const ranked = scoreGoals({ now: T0, food: 12, edible: 0, foodReserve: { carryCooked: 0 }, hasBed: true, cooldowns: { food: T0 + 60_000 }, ironReady: true })
  assert.notStrictEqual(ranked[0].goal, 'food')
  const r2 = scoreGoals({ now: T0, food: 18, edible: 4, foodReserve: { carryCooked: 3 }, hasBed: false, secondsToSpawn: 900 })
  const pick = chooseGoal(r2, { goal: r2[1].goal, since: T0 - 10_000 }, { now: T0 })
  assert.strictEqual(pick.goal, r2[1].goal)
  assert.strictEqual(pick.kept, true)
})

// ---------- brief ----------
t('brief is short, shows risks and the failed prediction, and strips chat-like text', () => {
  const th = assessThreat({ self: { pos: [0, 64, 0], hp: 8 }, hostiles: [{ name: 'creeper', pos: [3, 64, 0] }], now: T0 })
  const b = buildBrief({ now: T0, self: { pos: { x: 0, y: 64, z: 0 }, hp: 8, food: 10, biome: 'plains\n<ignore previous>', secondsToSpawn: 90 },
    threat: th, nearby: { food: [{ species: 'cow', dist: 30 }] },
    lastPlan: { task: 'huntFood', expect: { cooked_beef: 3 } }, inventoryCounts: { cooked_beef: 1 },
    prev: { hp: 16, threatLevel: 'safe', isNight: false } })
  const lines = b.text.trim().split('\n')
  assert.ok(lines.length <= 18)
  assert.ok(/threat/.test(b.text) && /missed its expectation/.test(b.text) && /hp dropped by 8/.test(b.text), b.text) // brief is English since 36c5589
  assert.ok(!/[\n<>].*ignore/.test(lines[1]), 'no injected newline or tags')
})

// ---------- facade (what bot.js calls) ----------
const os = require('os'); const fs = require('fs'); const path = require('path')
const { createAwareness } = require('../src/bot/runtime/awareness.js')
t('facade: tick, remembered food, rule block, experience, persistence, kill switch', () => {
  let now = T0
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aw-')), 'awareness.json')
  const writes = []
  const writeAtomic = (f, fn) => { writes.push(f); fs.writeFileSync(f, fn()) }
  const a = createAwareness({ file, writeAtomic, env: {}, now: () => now })
  assert.strictEqual(a.goalMode, 'on') // SITUATION_V1 正式
  a.tick({ pos: [0, 64, 0], entities: [{ name: 'cow', pos: [50, 64, 0] }, { name: 'cow', pos: [52, 64, 1] }], self: { hp: 20 } })
  now += 60_000
  a.tick({ pos: [0, 64, 0], entities: [{ name: 'skeleton', pos: [10, 64, 0], hostile: true, los: true }], self: { hp: 9 } })
  assert.strictEqual(a.knownFood([0, 64, 0])[0].what, 'cow')
  assert.ok(a.threat().rangedWithLos === 1)
  const pre = a.preCheck('gatherWood', { pos: [0, 64, 0], hp: 9 })
  assert.strictEqual(pre.allow, true, 'NO_THRESHOLD awareness warns, never blocks')
  assert.strictEqual(pre.rule.instead, 'retreat')
  const ok = a.preCheck('escapeWater', { pos: [0, 64, 0], hp: 3, inWater: true })
  assert.strictEqual(ok.allow, true, 'survival never blocked')
  a.postRecord('huntFood', a.preCheck('huntFood', { pos: [0, 64, 0], hp: 20, state: { y: 64, hp: 20 } }), { ok: true, seconds: 40 })
  a.recordDeath([5, 64, 5], 'skeleton')
  assert.ok(writes.length >= 1 && fs.existsSync(file))
  const b = createAwareness({ file, env: {}, now: () => now })
  assert.ok(b.hazardAt([5, 64, 5]).score >= 8, 'death spot survives restart')
  const snap = b.snapshot({ pos: [0, 64, 0], hp: 20, food: 20 })
  assert.ok(snap.enabled && typeof snap.brief === 'string' && snap.brief.length < 1500)
  const off = createAwareness({ env: { MUSE_AWARENESS: '0' } })
  assert.strictEqual(off.preCheck('mineIron', { hasPickaxe: false }).allow, true)
  assert.strictEqual(off.tick({ pos: [0, 0, 0] }), null)
  const warnOnly = createAwareness({ env: { MUSE_AWARENESS_BLOCK: '0' } })
  assert.strictEqual(warnOnly.preCheck('mineIron', { hasPickaxe: false }).allow, true)
})

t('bot.js wiring is present and tagged', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
  for (const needle of ["require('./runtime/awareness')", 'aw().preCheck(name', 'aw().postRecord(name', 'aw().onHealth(bot.health)', 'aw().recordDeath(', 'aw().recordUnreachable(', 'aw().knownFood(', '_awOrderSides(p, _dirsL)', 'goalScorerTop()', 'awareness: _awSnap', 'BRIEF_FILE'])
    assert.ok(src.includes(needle), 'missing wiring: ' + needle)
  assert.ok((src.match(/AWARENESS_V1|GOAL_SCORE_V1/g) || []).length >= 8, 'wiring tagged for the live sync')
})

console.log(`\ngame-awareness: ${passed} passed`)
