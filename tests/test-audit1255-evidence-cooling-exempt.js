// AUDIT1255_EVIDENCE_COOLING_EXEMPT_V1 (2026-12-23 audit-1255): sealed sand
// hole (-8.4,61,808.5) >1h zero displacement, hp13/food12, pillager 6.8
// closing 0.0 + creeper 10.3 holding the exit, cover 0.563. fleeOrFight /
// nightShelter policy-deferred in ~1s alternation (repeat 2847/1497,
// cooling 240s recorded but never consumed because both were blanket
// dispatch-cooling exempt), sand digs interrupted 727x, SUFFOCATION_
// INTERRUPT 719x from a leaked flag with eye clear and hp constant.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1255_EVIDENCE_COOLING_EXEMPT_V1'), 'marker')
assert.ok(src.includes('AUDIT1255 native dispatch consumes flee cooling'), 'dispatchSurvival flee cooling wired')
assert.ok(src.includes('AUDIT1255 cleared leaked flag'), 'suffocation flag self-heal wired')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return eval('(' + m[0].replace('function ' + name, 'function') + ')') }
const ev = extract('coolingExemptEvidenceDecision')
const ranged = extract('rangedNoFireEvidenceDecision')
// dispatchCoolingDecision references the exempt sets; provide them.
const DISPATCH_COOLING_EXEMPT = new Set(['fleeOrFight', 'escapeWater', 'escapeEnclosed', 'unstuck', 'nightShelter', 'sealShelter', 'sleep', 'eat', 'strategyDeathReset'])
const DISPATCH_COOLING_EVIDENCE_TASKS = new Set(['fleeOrFight', 'nightShelter'])
const dispatch = eval('(' + src.match(/function dispatchCoolingDecision \([\s\S]*?\n}/)[0].replace('function dispatchCoolingDecision', 'function') + ')')

// Live replay: stationary pillager holder, no damage -> not urgent, cooling consumed.
const holder = ev('fleeOrFight', { nearestDist: 6.8, closingSpeed: 0, recentDamageMs: 3600000 })
assert.strictEqual(holder.urgent, false, JSON.stringify(holder))
assert.strictEqual(dispatch('fleeOrFight', true, holder), 'defer', 'recorded cooling defers stationary-holder flee re-dispatch')
const shelterDay = ev('nightShelter', { nearestDist: 6.8, closingSpeed: 0, recentDamageMs: 3600000, enclosed: false, mustShelter: false, secondsToSpawn: 480 })
assert.strictEqual(shelterDay.urgent, false, JSON.stringify(shelterDay))
assert.strictEqual(dispatch('nightShelter', true, shelterDay), 'defer', 'daytime shelter spin eats cooling')

// True flee still immediate: closing-in, contact, fresh damage.
assert.strictEqual(ev('fleeOrFight', { nearestDist: 6, closingSpeed: 2, recentDamageMs: 3600000 }).urgent, true, 'closing zombie eta 3s')
assert.strictEqual(dispatch('fleeOrFight', true, ev('fleeOrFight', { nearestDist: 6, closingSpeed: 2, recentDamageMs: 3600000 })), 'run')
assert.strictEqual(ev('fleeOrFight', { nearestDist: 2.8, closingSpeed: 0, recentDamageMs: 3600000 }).urgent, true, 'contact range')
assert.strictEqual(ev('fleeOrFight', { nearestDist: 12, closingSpeed: 0, recentDamageMs: 800 }).urgent, true, 'fresh damage')
assert.strictEqual(ev('fleeOrFight', { nearestDist: 6.8, closingSpeed: 2.5, recentDamageMs: 3600000 }).urgent, true, 'pillager itself closing')

// Night shelter urgency: spawn window / must-shelter / worsening cover run at once.
assert.strictEqual(dispatch('nightShelter', true, ev('nightShelter', { nearestDist: 20, closingSpeed: 0, recentDamageMs: 3600000, enclosed: false, mustShelter: true, secondsToSpawn: 0 })), 'run')
assert.strictEqual(dispatch('nightShelter', true, ev('nightShelter', { nearestDist: 20, closingSpeed: 0, recentDamageMs: 3600000, enclosed: false, mustShelter: false, secondsToSpawn: 45 })), 'run', 'spawn window approaching')
assert.strictEqual(dispatch('nightShelter', true, ev('nightShelter', { nearestDist: 20, closingSpeed: 0, recentDamageMs: 3600000, enclosed: false, mustShelter: false, secondsToSpawn: 480, coverWorsening: true })), 'run', 'cover worsening')

// Non-evidence reflexes stay blanket-exempt; non-exempt tasks still defer;
// no cooling always runs.
assert.strictEqual(dispatch('escapeWater', true, holder), 'run')
assert.strictEqual(dispatch('unstuck', true, holder), 'run')
assert.strictEqual(dispatch('gatherWood', true, holder), 'defer')
assert.strictEqual(dispatch('fleeOrFight', false, holder), 'run')

// Partial cover prices the firing line: live pillager geometry/evidence.
const covered = ranged({ hostileName: 'pillager', hostileDist: 6.8, los: true, enclosed: false, coverValue: 0.563, obsSecs: 3600, hostileClosingSpeed: 0, recentDamageMs: 3600000, hp: 13 })
const open = ranged({ hostileName: 'pillager', hostileDist: 6.8, los: true, enclosed: false, coverValue: 0, obsSecs: 3600, hostileClosingSpeed: 0, recentDamageMs: 3600000, hp: 13 })
assert.ok(covered.geometry >= 0.563 && covered.evidence > open.evidence, JSON.stringify({ covered, open }))
assert.ok(covered.factor < 0.55, 'covered no-fire factor decays watchdog pressure: ' + JSON.stringify(covered))
// Fresh damage collapses covered evidence (real firing line).
const hit = ranged({ hostileName: 'pillager', hostileDist: 6.8, los: true, enclosed: false, coverValue: 0.563, obsSecs: 3600, hostileClosingSpeed: 0, recentDamageMs: 500, hp: 13 })
assert.ok(hit.evidence < 0.1, JSON.stringify(hit))
// Closing pillager collapses calm even behind cover.
const closing = ranged({ hostileName: 'pillager', hostileDist: 6.8, los: true, enclosed: false, coverValue: 0.563, obsSecs: 3600, hostileClosingSpeed: 2.5, recentDamageMs: 3600000, hp: 13 })
assert.ok(closing.evidence < covered.evidence * 0.5, JSON.stringify(closing))

console.log('test-audit1255-evidence-cooling-exempt PASS')
