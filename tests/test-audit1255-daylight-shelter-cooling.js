// AUDIT1255_DAYLIGHT_SHELTER_COOLING_V1 (2026-12-26 12:55 Taipei):
// open daylight (-34.5,80,791.5) hp6.5/food0, skeleton 13.7-15 closing
// ~0, no hit all window; nightShelter started 90x/25min every ~1.9s,
// each pricing AUDIT0325 deferDaylight (work ~7-11 >> seal ~0.9-1.3)
// and policy-cancelling, cooling 240s recorded but never consumed
// because DEATH237 ranged urgency kept nightShelter cooling-exempt.
// Zero wood/food income while daylight burned.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1255_DAYLIGHT_SHELTER_COOLING_V1'), 'marker')
assert.ok(src.includes('daylightShelterDefer'), 'wiring')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return eval('(' + m[0].replace('function ' + name, 'function') + ')') }
const ev = extract('coolingExemptEvidenceDecision')
const daytime = extract('audit0325DaytimeShelterDecision')
const DISPATCH_COOLING_EXEMPT = new Set(['fleeOrFight', 'escapeWater', 'escapeEnclosed', 'unstuck', 'nightShelter', 'sealShelter', 'sleep', 'eat', 'strategyDeathReset'])
const DISPATCH_COOLING_EVIDENCE_TASKS = new Set(['fleeOrFight', 'nightShelter'])
const dispatch = eval('(' + src.match(/function dispatchCoolingDecision \([\s\S]*?\n}/)[0].replace('function dispatchCoolingDecision', 'function') + ')')

// Live replay: shelter's own pricing defers daylight.
const live = daytime({ secondsToSpawn: 223, leadSeconds: 61, surfaceSpawn: false, deepDark: false, shelterDue: false, enclosed: false, hostileDist: 12.2, closingSpeed: 0, damageFresh: 0, hp: 6.5, food: 0, hasPick: false })
assert.strictEqual(live.action, 'deferDaylight', JSON.stringify(live))
// With that proof, ranged urgency no longer exempts nightShelter cooling.
const spin = ev('nightShelter', { nearestDist: 12.2, closingSpeed: 0, recentDamageMs: 3600000, enclosed: false, mustShelter: false, secondsToSpawn: 223, rangedExposureUrgency: 0.85, daylightShelterDefer: true })
assert.strictEqual(spin.urgent, false, JSON.stringify(spin))
assert.strictEqual(spin.daylightShelterDefer, true)
assert.strictEqual(dispatch('nightShelter', true, spin), 'defer', 'recorded cooling consumed, field/flee own the slot')

// Counterexamples: without the deferDaylight proof, ranged urgency
// still exempts (DEATH237 preserved); fleeOrFight unchanged.
const noProof = ev('nightShelter', { nearestDist: 12.2, closingSpeed: 0, recentDamageMs: 3600000, enclosed: false, mustShelter: false, secondsToSpawn: 223, rangedExposureUrgency: 0.85, daylightShelterDefer: false })
assert.strictEqual(noProof.urgent, true, JSON.stringify(noProof))
assert.strictEqual(dispatch('nightShelter', true, noProof), 'run')
assert.strictEqual(ev('fleeOrFight', { nearestDist: 12.2, closingSpeed: 0, recentDamageMs: 3600000, rangedExposureUrgency: 0.85, daylightShelterDefer: true }).urgent, true, 'flee ranged exemption untouched')

// Worsening flips AUDIT0325 to seal, so the proof clears and shelter
// runs at once: fresh damage, spawn window, must-shelter, enclosed.
const hit = daytime({ secondsToSpawn: 223, leadSeconds: 61, surfaceSpawn: false, deepDark: false, shelterDue: false, enclosed: false, hostileDist: 12.2, closingSpeed: 0, damageFresh: 1, hp: 6.5, food: 0, hasPick: false })
assert.strictEqual(hit.action, 'seal', JSON.stringify(hit))
assert.strictEqual(dispatch('nightShelter', true, ev('nightShelter', { nearestDist: 20, closingSpeed: 0, recentDamageMs: 3600000, enclosed: false, mustShelter: true, secondsToSpawn: 0, daylightShelterDefer: true })), 'run', 'mustShelter overrides defer proof')
assert.strictEqual(dispatch('nightShelter', true, ev('nightShelter', { nearestDist: 12.2, closingSpeed: 0, recentDamageMs: 500, enclosed: false, mustShelter: false, secondsToSpawn: 223, rangedExposureUrgency: 0.85, daylightShelterDefer: false })), 'run', 'fresh damage, no defer proof')
assert.strictEqual(dispatch('nightShelter', false, spin), 'run', 'no cooling always runs')

console.log('test-audit1255-daylight-shelter-cooling PASS')
