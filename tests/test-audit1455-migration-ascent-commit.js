// AUDIT1455_MIGRATION_ASCENT_COMMIT_V1 (2026-12-23 audit-1455): the
// AUDIT1355 ascend decision fired 06:38:54Z (segments=26, risk decayed)
// but 06:39:13Z logged MIGRATION_V1 done ascended=0 surfaced=false --
// the hand-rolled ascent dug only front dy1/dy2, jump head-clipped its
// own ceiling, broke on first no-progress, and completion was priced
// on horizontal displacement (moved=29.4). Nested escape stair digs
// then died to MINDCRAFT_REFLEX_INTERRUPT (06:39:14/21/29Z) under a
// stationary distant holder with no damage dealt.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1455_MIGRATION_ASCENT_COMMIT_V1'), 'marker')
assert.ok(src.includes('AUDIT1255_EVIDENCE_COOLING_EXEMPT_V1'), 'AUDIT1255 retained')
assert.ok(src.includes('AUDIT1355_MIGRATION_DAYLIGHT_EXIT_V1'), 'AUDIT1355 retained')
assert.ok(src.includes('await stairUp(_ascentCap, false)'), 'ascent reuses stairUp headroom clearing')
assert.ok(src.includes('return _ascentDec.complete'), 'return is surface evidence, not displacement')
assert.ok(!src.includes('return movedTotal >= 8'), 'displacement completion removed')
assert.ok(src.includes('__escapeDigBusy'), 'nested escape dig slot wired')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return eval('(' + m[0].replace('function ' + name, 'function') + ')') }
const ascent = extract('migrationAscentDecision')
const escDig = extract('escapeDigInterruptDecision')
const cooling = extract('coolingExemptEvidenceDecision')

// Log replay 06:39:13Z: ascended=0, surfaced=false, moved=29.4 must NOT
// declare done.
const replay = ascent({ surfaced: false, gainedY: 0, ascended: 0 })
assert.strictEqual(replay.complete, false, JSON.stringify(replay))
assert.strictEqual(replay.outcome, 'ascent_failed', JSON.stringify(replay))
// Partial height gain still underground is progress evidence, not done.
const partial = ascent({ surfaced: false, gainedY: 6, ascended: 6 })
assert.strictEqual(partial.complete, false, JSON.stringify(partial))
// Surface evidence completes even with modest counted steps.
const surfaced = ascent({ surfaced: true, gainedY: 14, ascended: 14 })
assert.strictEqual(surfaced.complete, true, JSON.stringify(surfaced))
assert.strictEqual(surfaced.outcome, 'surfaced', JSON.stringify(surfaced))

// Escape dig interrupt pricing, shared AUDIT1255 urgency evidence.
// Stationary holder 17.8 away, closing 0, no damage (06:38:57Z enemy
// distance=17.8, hp constant 11): dig commits, no interrupt.
const holder = cooling('fleeOrFight', { nearestDist: 17.8, closingSpeed: 0, recentDamageMs: null })
assert.strictEqual(holder.urgent, false, JSON.stringify(holder))
assert.strictEqual(escDig({ escapeDigBusy: true, evidence: holder }).interrupt, false)
// Enderman 12.8 stationary, no damage: still commits.
const enderman = cooling('fleeOrFight', { nearestDist: 12.8, closingSpeed: 0, recentDamageMs: null })
assert.strictEqual(escDig({ escapeDigBusy: true, evidence: enderman }).interrupt, false, JSON.stringify(enderman))
// True closing: ETA ~2s interrupts immediately.
const closing = cooling('fleeOrFight', { nearestDist: 6, closingSpeed: 3, recentDamageMs: null })
assert.strictEqual(closing.urgent, true, JSON.stringify(closing))
assert.strictEqual(escDig({ escapeDigBusy: true, evidence: closing }).interrupt, true)
// Contact interrupts.
const contact = cooling('fleeOrFight', { nearestDist: 2, closingSpeed: 0, recentDamageMs: null })
assert.strictEqual(escDig({ escapeDigBusy: true, evidence: contact }).interrupt, true, JSON.stringify(contact))
// Fresh damage interrupts even from a distant holder.
const damaged = cooling('fleeOrFight', { nearestDist: 17.8, closingSpeed: 0, recentDamageMs: 500 })
assert.strictEqual(escDig({ escapeDigBusy: true, evidence: damaged }).interrupt, true, JSON.stringify(damaged))
// No escape dig owning the slot: reflex path unchanged.
assert.strictEqual(escDig({ escapeDigBusy: false, evidence: holder }).interrupt, true)

console.log('test-audit1455-migration-ascent-commit PASS')
