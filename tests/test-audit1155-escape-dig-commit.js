// AUDIT1155_ESCAPE_DIG_COMMIT_V1 (2026-12-26 audit-1155): dawn escape
// digs under outer gatherWood/collectFood (stairDig toward grass at
// (-33,66,788), skeleton@14.9 dy-8 closing~0, awareness no_los/
// unreachable, hp6.5/food0 unchanged >1h) died in <1s with
// COMBAT_REFLEX_INTERRUPT at watchdog pressure 1.249 repeatedly into
// late morning. AUDIT1125 priced only the alt-dig commit; the general
// escapeIfEnclosed dig owned __escapeDigBusy but published no commit,
// so watchdog/requestReflex priced the outer field-task name and
// stopDigging-ed the escape itself. Fix: every escape dig publishes
// the same priced commit (sealed-wait/stall margin x still/no-damage
// evidence) that sleep/watchdog/requestReflex re-price against live
// exposure; contact/blast, closing ETA, open unenclosed firing line,
// fresh damage and spawn darkness still interrupt.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1155_ESCAPE_DIG_COMMIT_V1'), 'marker')
assert.ok(/async function escapeIfEnclosed \(\)[\s\S]{0,2600}__sealedAltDigCommit = \{ margin: _inputs1155\.margin/.test(src), 'general escape dig publishes priced commit')
assert.ok(src.includes('commit adds a hold, never a new interrupt'), 'sleep layer: commit only adds hold')
const seg1 = src.slice(src.indexOf('function audit1155EscapeDigCommitInputs'), src.indexOf('async function escapeIfEnclosed'))
const seg2 = src.slice(src.indexOf('function audit1125AltDigCommitDecision'), src.indexOf('function gazeAlignmentNow'))
const { audit1155EscapeDigCommitInputs, audit1125AltDigCommitDecision } = new Function(seg1 + seg2 + ';return {audit1155EscapeDigCommitInputs, audit1125AltDigCommitDecision}')()

// Incident inputs: sealed ~675s at dawn, skeleton still/no damage >1h.
const inputs = audit1155EscapeDigCommitInputs({ sealedWaitSecs: 675, stallSecs: 600, stillSecs: 3600, damageAgeSecs: 3600, closingSpeed: 0 })
assert.ok(inputs.margin > 20 && inputs.evidence > 0.85, 'incident margin/evidence priced high: ' + JSON.stringify(inputs))
const incident = { hostileName: 'skeleton', hostileDist: 14.9, hostileClosingSpeed: 0, los: false, enclosed: true, hp: 6.5, recentDamageMs: 3600000, spawnDarkness: false, waitMargin: inputs.margin, altEvidence: inputs.evidence }
const live = audit1125AltDigCommitDecision(incident)
assert.strictEqual(live.interrupt, false, 'incident escape dig commits: ' + live.reason)
// Sealed gap LOS still commits (walls block arrows, no damage landed).
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, los: true }).interrupt, false, 'sealed gap LOS commits')
// Counterexamples must still interrupt.
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, los: true, enclosed: false, hp: 20 }).interrupt, true, 'open unenclosed firing line interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, hostileName: 'zombie', hostileDist: 2.3, los: true }).interrupt, true, 'melee contact interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, hostileName: 'creeper', hostileDist: 2.3, los: true, hp: 20 }).interrupt, true, 'creeper contact interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, hostileClosingSpeed: 1.2 }).interrupt, true, 'closing holder interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, recentDamageMs: 800 }).interrupt, true, 'fresh damage interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, spawnDarkness: true }).interrupt, true, 'spawn darkness interrupts')
// Continuous: margin/evidence grow with wait/observation, collapse with
// closing approach or fresh damage (damage age caps observation).
const m = o => audit1155EscapeDigCommitInputs(o).margin
assert.ok(m({ sealedWaitSecs: 1800 }) > m({ sealedWaitSecs: 300 }) && m({ sealedWaitSecs: 300 }) > m({ sealedWaitSecs: 0 }), 'margin continuous in wait')
const e = o => audit1155EscapeDigCommitInputs(o).evidence
assert.ok(e({ stillSecs: 3600, damageAgeSecs: 3600, closingSpeed: 0 }) > e({ stillSecs: 60, damageAgeSecs: 3600, closingSpeed: 0 }), 'evidence grows with observation')
assert.ok(e({ stillSecs: 3600, damageAgeSecs: 5, closingSpeed: 0 }) < 0.1, 'fresh damage caps evidence')
assert.ok(e({ stillSecs: 3600, damageAgeSecs: 3600, closingSpeed: 2 }) < e({ stillSecs: 3600, damageAgeSecs: 3600, closingSpeed: 0 }) * 0.2, 'closing collapses evidence')
console.log('test-audit1155-escape-dig-commit PASS', JSON.stringify({ inputs, live: live.reason }))
