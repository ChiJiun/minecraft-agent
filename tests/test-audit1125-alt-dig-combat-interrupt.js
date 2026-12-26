// AUDIT1125_ALT_DIG_COMBAT_INTERRUPT_V1 (2026-12-26 audit-1125): sealed
// (-28.3,62,789.5) hp6.5/food0 from 02:44Z through a full day, skeleton
// @14.1 dy-7 closing~0 ev0.92 no-LOS. AUDIT0425 alt-dig pricing won
// repeatedly (waited 1175->2579s, waitCost 69->82 vs best score ~3) but
// every stairUp died in 0.3-0.9s with COMBAT_REFLEX_INTERRUPT, moved=0
// (>=6x): dispatch was unstuckMove, which never set __escapeDigBusy, so
// the AUDIT1455 evidence-conditional sleep exemption never applied; the
// watchdog priced skill=organizeInventory at pressure 0.81-0.95 (no-fire
// evidence hpMargin-capped at hp6.5, AUDIT1725 hold unreachable), and
// requestReflex arbitration set __combatReflex=true while parking the
// reflex pending, which sleep() threw on. Fix: sealedAltDigOut owns the
// escape-dig slot and publishes the priced commit (wait margin x
// still/no-damage evidence); sleep (escapeDigInterruptNow), watchdog and
// requestReflex all re-price that commit continuously against live
// exposure -- contact/blast, closing ETA, open ranged firing line, fresh
// damage, spawn darkness interrupt at once; stationary no-LOS no-damage
// holder while sealed commits however low hp is.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1125_ALT_DIG_COMBAT_INTERRUPT_V1'), 'marker')
assert.ok(src.includes('globalThis.__sealedAltDigCommit = { margin:'), 'alt-dig publishes priced commit')
assert.ok(/__escapeDigBusy = \(globalThis\.__escapeDigBusy \|\| 0\) \+ 1[\s\S]{0,900}await stairUp\(12, true\)/.test(src), 'sealedAltDigOut owns escape-dig slot across stairUp (unstuck dispatch path included)')
assert.ok(src.includes('audit1125AltDigCommitNow()'), 'interrupt layers consume commit pricing')
const seg = src.slice(src.indexOf('function audit1125AltDigCommitDecision'), src.indexOf('function gazeAlignmentNow'))
const { audit1125AltDigCommitDecision } = new Function(seg + ';return {audit1125AltDigCommitDecision}')()

// Incident replay: skeleton@14.1 closing~0 no-LOS enclosed hp6.5,
// waitCost 69.35 best score 3.01 (margin 66.3), evidence 0.92 -> commit.
const incident = { hostileName: 'skeleton', hostileDist: 14.1, hostileClosingSpeed: 0, los: false, enclosed: true, hp: 6.5, recentDamageMs: null, spawnDarkness: false, waitMargin: 66.3, altEvidence: 0.92 }
const live = audit1125AltDigCommitDecision(incident)
assert.strictEqual(live.interrupt, false, 'incident alt-dig commits, reflex does not veto: ' + live.reason)
assert.ok(live.pressure < 0.2 && live.commitValue > 0.8, 'stationary no-LOS holder prices near zero at hp6.5: ' + live.reason)
// Same holder, thin margin / weak evidence: commit value collapses
// continuously, exposure terms take over sooner.
assert.ok(audit1125AltDigCommitDecision({ ...incident, waitMargin: 1, altEvidence: 0.1 }).commitValue < live.commitValue - 0.4, 'commit value is continuous in margin x evidence')

// Counterexamples must still interrupt.
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, hostileName: 'zombie', hostileDist: 2.3, los: true }).interrupt, true, 'melee contact interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, hostileName: 'creeper', hostileDist: 2.3, los: true, hp: 20 }).interrupt, true, 'creeper contact interrupts at full hp')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, hostileDist: 10, los: true, enclosed: false, hp: 20 }).interrupt, true, 'open ranged firing line interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, hostileDist: 14, los: true, enclosed: false, hp: 20 }).interrupt, true, 'far-edge open LOS still interrupts a priced dig')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, hostileName: 'zombie', hostileDist: 14, hostileClosingSpeed: 2.5, los: true, enclosed: false, hp: 20 }).interrupt, true, 'measured closing approach interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, hostileDist: 12, hostileClosingSpeed: 1.2, los: false }).interrupt, true, 'closing ranged holder interrupts even sealed/no-LOS')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, recentDamageMs: 800 }).interrupt, true, 'fresh damage interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, spawnDarkness: true }).interrupt, true, 'surface spawn darkness interrupts, shelter wait owns the night')
// Sealed gap LOS (partial firing line) with the same priced evidence
// still commits: walls block arrows, holder never landed damage.
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, los: true }).interrupt, false, 'sealed gap LOS, stationary no-damage holder still commits')
// Continuous: pressure grows as the holder closes / damage freshens;
// commit grows with margin. No step flips except the argmax crossing.
const p = o => audit1125AltDigCommitDecision({ ...incident, ...o }).pressure
assert.ok(p({ hostileName: 'zombie', hostileDist: 6, los: true, enclosed: false }) > p({ hostileName: 'zombie', hostileDist: 12, los: true, enclosed: false }), 'pressure grows with proximity')
assert.ok(p({ recentDamageMs: 1000 }) > p({ recentDamageMs: 20000 }), 'pressure decays as damage ages')
const c = o => audit1125AltDigCommitDecision({ ...incident, ...o }).commitValue
assert.ok(c({ waitMargin: 100 }) > c({ waitMargin: 10 }) && c({ waitMargin: 10 }) > c({ waitMargin: 0 }), 'commit grows with wait margin')
console.log('test-audit1125-alt-dig-combat-interrupt PASS', JSON.stringify({ live: live.reason }))
