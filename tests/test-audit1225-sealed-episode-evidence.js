// AUDIT1225_SEALED_EPISODE_EVIDENCE_V1 (2026-12-26 audit-1225): AUDIT1155
// commit held once (04:12:37Z margin25.6 ev0.87) then every daytime
// stairDig died in ~0.5s COMBAT_REFLEX_INTERRUPT, pos (-33.4,63,787.5)
// unchanged tod308->12308, zero wood/food, hp6.5 constant since 02:39Z.
// Evidence was capped by nearest holder stillSecs (wandering skeleton
// 13.7-14.9, dy-8, no landed hit) and margin by the holding-list wait
// clock (never accumulates for unreachable/no-LOS holder). Fix prices
// margin/evidence from sealed episode duration + enclosed/no-damage
// observation; live exposure still interrupts in the shared decision.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1225_SEALED_EPISODE_EVIDENCE_V1'), 'marker')
assert.ok(src.includes('__sealedEpisodeSince'), 'episode clock tracked')
const seg1 = src.slice(src.indexOf('function audit1155EscapeDigCommitInputs'), src.indexOf('async function escapeIfEnclosed'))
const seg2 = src.slice(src.indexOf('function audit1125AltDigCommitDecision'), src.indexOf('function gazeAlignmentNow'))
const { audit1155EscapeDigCommitInputs, audit1125AltDigCommitDecision } = new Function(seg1 + seg2 + ';return {audit1155EscapeDigCommitInputs, audit1125AltDigCommitDecision}')()

// Incident replay: wandering holder (stillSecs small), sealed episode
// through the night + morning attempts, no damage for >1.5h.
const inputs = audit1155EscapeDigCommitInputs({ sealedWaitSecs: 0, sealedEpisodeSecs: 900, stallSecs: 0, stillSecs: 4, damageAgeSecs: 5400, closingSpeed: 0 })
assert.ok(inputs.margin > 20 && inputs.evidence > 0.8, 'episode margin/evidence priced high: ' + JSON.stringify(inputs))
const incident = { hostileName: 'skeleton', hostileDist: 14.2, hostileClosingSpeed: 0, los: true, enclosed: true, hp: 6.5, recentDamageMs: 5400000, spawnDarkness: false, waitMargin: inputs.margin, altEvidence: inputs.evidence }
assert.strictEqual(audit1125AltDigCommitDecision(incident).interrupt, false, 'sealed-gap wandering holder commits: ' + audit1125AltDigCommitDecision(incident).reason)
// Old inputs (no episode) reproduce the collapse.
const old = audit1155EscapeDigCommitInputs({ sealedWaitSecs: 0, stallSecs: 0, stillSecs: 4, damageAgeSecs: 5400, closingSpeed: 0 })
assert.ok(old.evidence < 0.1 && old.margin < 1, 'pre-fix inputs collapse: ' + JSON.stringify(old))
// Counterexamples still interrupt.
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, los: true, enclosed: false, hp: 20 }).interrupt, true, 'open firing line interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, hostileName: 'creeper', hostileDist: 2.3 }).interrupt, true, 'creeper contact interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, hostileClosingSpeed: 1.2 }).interrupt, true, 'closing holder interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, recentDamageMs: 800 }).interrupt, true, 'fresh damage interrupts')
assert.strictEqual(audit1125AltDigCommitDecision({ ...incident, spawnDarkness: true }).interrupt, true, 'spawn darkness interrupts')
// Fresh damage caps episode observation too; evidence grows with episode.
const e = o => audit1155EscapeDigCommitInputs(o).evidence
assert.ok(e({ sealedEpisodeSecs: 900, stillSecs: 4, damageAgeSecs: 5, closingSpeed: 0 }) < 0.1, 'fresh damage caps episode evidence')
assert.ok(e({ sealedEpisodeSecs: 900, stillSecs: 4, damageAgeSecs: 5400, closingSpeed: 0 }) > e({ sealedEpisodeSecs: 60, stillSecs: 4, damageAgeSecs: 5400, closingSpeed: 0 }), 'evidence grows with sealed episode')
console.log('test-audit1225-sealed-episode-evidence PASS', JSON.stringify({ inputs, old }))
