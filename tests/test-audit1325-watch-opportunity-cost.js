// AUDIT1325_WATCH_OPPORTUNITY_COST_V1 (2026-12-27 13:25 Taipei audit):
// dawn hp20/food18->16 empty pack, watch 0.75->0.745 beside neutral
// enderman@12.2 (evidence 0.851, closing 0, no fresh damage) while
// exposed-defer accumulated 134s/87 and gatherWood/collectFood
// low-hp-deferred vs stationary pillager@14 (risk 0.078 > benefit 0.033);
// whole daylight zero logs/food, food 18->7. Watch/hold now carries the
// blocked task's opportunity cost, shared combat + shelter-exit pricing.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1325_WATCH_OPPORTUNITY_COST_V1'), 'marker')
assert.ok(src.includes('DEATH271') || src.includes('death271'), 'superset DEATH271 kept')
const seg = (a, b) => src.slice(src.indexOf(a), src.indexOf(b))
const { audit1325WatchOpportunityDecision } = new Function(seg('function audit1325WatchOpportunityDecision', 'function combatDecision') + ';return {audit1325WatchOpportunityDecision}')()
const d = audit1325WatchOpportunityDecision
const base = { hp: 20, food: 16, tod: 8904, exposedDeferSecs: 134, exposedDeferCount: 87, neutralEvidence: 0.851, scaffold: 1 }
const enderman = { name: 'enderman', d: 12.2, closingSpeed: 0, stillSecs: 120, los: true }

// Incident: watch utility 0.745 must yield -- penalty alone exceeds it,
// relocate bonuses lift flee/barrier, executor commit fires.
const incident = d(base, enderman)
assert.ok(incident.watchPenalty > 0.745, 'incident watch yields: ' + incident.reason)
assert.ok(incident.fleeBonus > 0.5 && incident.barrierBonus > 0.5, 'relocate gains: ' + incident.reason)
assert.strictEqual(incident.commitRelocate, true, incident.reason)
// Field-defer side: pillager@14 benefit gap was 0.078-0.033=0.045.
const pillager = d({ ...base, neutralEvidence: 0, holdSecs: 160, rebuildDeficit: 1 }, { name: 'pillager', d: 14, closingSpeed: 0, stillSecs: 160, los: true })
assert.ok(pillager.fieldBenefitAdd > 0.045, 'pillager field benefit releases: ' + pillager.reason)
// Cost grows continuously with defer evidence (not a step).
const early = d({ ...base, exposedDeferSecs: 5, exposedDeferCount: 2 }, enderman)
const mid = d({ ...base, exposedDeferSecs: 40, exposedDeferCount: 34 }, enderman)
assert.ok(early.cost < mid.cost && mid.cost < incident.cost, `defer continuous ${early.cost} ${mid.cost} ${incident.cost}`)
assert.strictEqual(early.commitRelocate, false, 'fresh watch does not relocate instantly: ' + early.reason)

// Counterexamples: watch/hold still wins (cost collapses, no commit).
const hold = (label, s, h) => { const r = d(s, h); assert.strictEqual(r.commitRelocate, false, label + ' must hold: ' + r.reason); assert.ok(r.cost < 0.3, label + ' cost low: ' + r.reason) }
hold('closing enderman', base, { ...enderman, d: 10.5, closingSpeed: 2.2, stillSecs: 0 })
hold('fresh damage', base, { ...enderman, recentDamageMs: 1000 })
hold('creeper fuse range', { ...base, neutralEvidence: 0 }, { name: 'creeper', d: 3.5, closingSpeed: 0.8, stillSecs: 5, los: true })
hold('night spawn darkness', { ...base, tod: 16000, nightSpawn: true }, enderman)
hold('low hp/food', { ...base, hp: 5, food: 4 }, enderman)
hold('contact zombie', { ...base, neutralEvidence: 0 }, { name: 'zombie', d: 2.5, closingSpeed: 1.5, stillSecs: 0, los: true })
hold('skeleton LOS in envelope, short no-hit', { ...base, neutralEvidence: 0, exposedDeferSecs: 30, exposedDeferCount: 5 }, { name: 'skeleton', d: 12, closingSpeed: 0, stillSecs: 10, los: true })
hold('enclosed seal', { ...base, enclosed: true }, enderman)
hold('low cover enderman', { ...base, lowCover: true }, enderman)
// Geared/fed: need collapses, cost well below incident.
const geared = d({ ...base, food: 20, weapon: true, armor: 4, shield: true, cooked: 3, scaffold: 20 }, enderman)
assert.ok(geared.cost < incident.cost * 0.5, 'geared fed need low: ' + geared.reason)

// Wiring: combat argmax, executor yield, shelter-exit benefit, defer inputs.
for (const needle of ['watchOpp1325.watchPenalty', 'watchOpp1325.fleeBonus', 'watchOpp1325.barrierBonus',
  'dec.watchOpp.commitRelocate', '_watchOpp1325.fieldBenefitAdd', 'exposedDeferSecs: (() => { try { return exposedDefer251Now()']) {
  assert.ok(src.includes(needle), 'wiring: ' + needle)
}
console.log('test-audit1325-watch-opportunity-cost PASS', incident.reason, '|', pillager.reason)
