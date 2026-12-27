// AUDIT1355_RESPAWN_DANGER_RELOCATE_V1 (2026-12-27 13:55 Taipei audit):
// dawn alt-dig escape clear=true beside skeleton@6.1 closing=0.00,
// AUDIT1725 no-fire evidence 0.924/obs329s, hp20/food5, daylight; then
// fleeOrFight immediately re-sealed via RESPAWN_DANGER_V1 score 5.07
// because 'digInOrLeave' only ever executed digInNow -- the Leave half
// was never priced or run. Seal->escape->seal burned daylight/food
// (food 7->4, zero logs/food). Dig-in vs relocate vs normal is now
// priced continuously; danger counterexamples keep dig-in winning.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1355_RESPAWN_DANGER_RELOCATE_V1'), 'marker')
assert.ok(src.includes('AUDIT1325_WATCH_OPPORTUNITY_COST_V1'), 'superset AUDIT1325 kept')
const m = src.match(/function respawnDangerDecision[\s\S]*?\n}\nfunction respawnDangerNow/)
assert(m, 'respawnDangerDecision present')
eval(m[0].replace(/\nfunction respawnDangerNow$/, ''))
const d = respawnDangerDecision

const deaths = Array.from({ length: 5 }, () => ({ ageMs: 3600000, dist: 10, ranged: true }))
const base = { recentDeaths: deaths, emptyInventory: false, shield: false, weapon: false, night: false, tod: 1072, hp: 20, food: 5, distToRespawn: 10, sealBlocks: 3, sealEscapeAgeMs: 60000, sealEscapeCount: 1, recentDamageMs: null }
const skel = { name: 'skeleton', d: 6.1, dy: 0, closingSpeed: 0, los: true, stillSecs: 329, noFireEvidence: 0.924, recentDamageMs: null }

// Incident replay: relocate beats dig-in (no daylight re-seal).
const incident = d({ ...base, hostiles: [skel] })
assert.strictEqual(incident.action, 'relocate', 'incident relocates: ' + incident.reason)
assert.ok(incident.relocateValue > incident.digInValue + 1, 'incident margin: ' + incident.reason)

// Continuous: relocate value rises with no-fire evidence and with
// just-escaped cycle evidence; falls as closing rises (no step gates).
const lessEvidence = d({ ...base, hostiles: [{ ...skel, noFireEvidence: 0.3 }] })
const noCycle = d({ ...base, sealEscapeAgeMs: null, sealEscapeCount: 0, hostiles: [skel] })
const slightClosing = d({ ...base, hostiles: [{ ...skel, closingSpeed: 0.6, noFireEvidence: 0.4 }] })
assert.ok(lessEvidence.relocateValue < incident.relocateValue, 'no-fire continuous')
assert.ok(noCycle.relocateValue < incident.relocateValue, 'cycle continuous')
assert.ok(slightClosing.relocateValue < incident.relocateValue, 'closing continuous')

// Counterexamples: dig-in/cover still wins.
const digIn = (label, s) => { const r = d(s); assert.strictEqual(r.action, 'digInOrLeave', label + ' must dig in: ' + r.reason) }
digIn('closing skeleton', { ...base, hostiles: [{ ...skel, closingSpeed: 2, noFireEvidence: 0, stillSecs: 0 }] })
digIn('fresh damage', { ...base, recentDamageMs: 1000, hostiles: [{ ...skel, recentDamageMs: 1000, noFireEvidence: 0.05 }] })
digIn('contact pillagers (deaths 111-113 shape)', { recentDeaths: [{ ageMs: 60000, dist: 2, ranged: true }], hostiles: [{ name: 'pillager', d: 2.2 }, { name: 'pillager', d: 3 }, { name: 'pillager', d: 6.4 }], emptyInventory: true, shield: false, weapon: false, night: true, distToRespawn: 1 })
digIn('creeper fuse range', { ...base, hostiles: [skel, { name: 'creeper', d: 3, closingSpeed: 0.8, los: true }] })
digIn('contact zombie', { ...base, hostiles: [skel, { name: 'zombie', d: 2.5, closingSpeed: 1.5, los: true }] })
digIn('spawn darkness', { ...base, night: true, nightSpawn: true, tod: 16000, hostiles: [skel] })
digIn('ranged LOS short no-hit', { ...base, food: 16, sealEscapeAgeMs: null, sealEscapeCount: 0, hostiles: [{ name: 'skeleton', d: 12, closingSpeed: 0, los: true, stillSecs: 10, noFireEvidence: 0.05 }] })
digIn('low hp/food no sprint', { ...base, hp: 6, food: 3, hostiles: [skel] })
digIn('enclosed seal', { ...base, enclosed: true, hostiles: [skel] })

// Legacy fields only (no AUDIT1355 inputs) keep old dig-in behavior,
// and a safe scene stays normal.
const legacy = d({ recentDeaths: [{ ageMs: 60000, dist: 2, ranged: true }, { ageMs: 120000, dist: 3, ranged: true }], hostiles: [{ name: 'pillager', d: 2.2 }, { name: 'pillager', d: 6.4 }], emptyInventory: true, shield: false, weapon: false, night: true, distToRespawn: 1 })
assert.strictEqual(legacy.action, 'digInOrLeave', 'legacy dig-in: ' + legacy.reason)
assert.strictEqual(d({ recentDeaths: [], hostiles: [], shield: true, weapon: true, distToRespawn: 80 }).action, 'normal')

// Wiring: caller executes relocate (barrier + move away), Now feeds
// shared AUDIT1725 evidence, cycle evidence recorded at escape/seal.
for (const needle of ["_rd.action === 'relocate'", 'AUDIT1355 respawn-danger relocate', 'placeBarrierToward(h)',
  'rangedNoFireEvidenceDecision({ hostileName: h.name', 'hostileClosingSpeedNow(h.e)', 'sealEscapeAgeMs:',
  '__sealEscapeCycle1355']) {
  assert.ok(src.includes(needle), 'wiring: ' + needle)
}
console.log('test-audit1355-respawn-danger-relocate PASS', incident.reason)
