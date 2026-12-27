// DEATH154_SEALED_EXIT_AQUATIC_ETA_V1 (2026-12-19 death-review): hp3/food0
// sealed shelter at (15,62,915) was safe until craftChain->unstuck dug
// out into shore water; a drowned closed from ~19 blocks to 2.3 and
// killed. Exit guards scanned only 9 blocks (leaveShelter 16) and
// sealedExitWaitDecision released every non-enderman beyond the binary
// envelope, discarding the continuous risk (hp3 drowned hitsToDie=1,
// risk at 20 blocks > exit benefit). Drowned are aquatic, do not burn
// at dawn, and pursue through the water the exit drops into. Fix:
// guards scan 24 blocks (class C scan bound; envelopes 9/12 unchanged),
// non-enderman hold = envelope OR priced wait, drowned risk scales
// with sensed exit water, waiting loops release on the holding list.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH154_SEALED_EXIT_AQUATIC_ETA_V1'), 'marker')
assert.ok(src.includes('sealedExitThreatNow(24, 9)'), 'unstuck/escape scan covers closing ETA')
assert.ok(src.includes('sealedExitThreatNow(24, 12)'), 'dawn exit scan covers closing ETA')
assert.ok(!src.includes('sealedExitThreatNow(9, 9)'), 'old 9-block scan gone')
assert.ok(!src.includes('sealedExitThreatNow(16, 12)'), 'old 16-block dawn scan gone')
assert.ok(src.includes('sealedExitHoldingList(sealedExitThreatNow(24, 9).holding') /* DEATH262 adds a hp/armor/shield ctx argument */, 'waiting loop releases on holding list (AUDIT0425 filtered list), not fixed distance')
assert.ok(src.includes('exitWaterEvidenceNow()'), 'exit water sensed for aquatic pricing')
const seg = src.slice(src.indexOf('function endermanNeutralDecision'), src.indexOf('function gazeAlignmentNow'))
const { sealedExitHostileDecision, sealedExitWaitDecision } =
  new Function(seg + ';return {sealedExitHostileDecision, sealedExitWaitDecision}')()

// Live replay: hp3 sealed, drowned ~19-20 blocks, exit into shore water.
for (const d of [19, 20]) {
  const w = sealedExitWaitDecision({ hp: 3, enclosed: true, envelopeDist: 9, exitWaterEvidence: 0.4, hostiles: [{ name: 'drowned', d, dy: 0, stillSecs: 0, hostileClosingSpeed: 1.5 }] })
  assert.strictEqual(w.wait, true, 'hp3 drowned@' + d + ' holds sealed exit ' + JSON.stringify(w.holding.map(h => h.decision)))
  assert.strictEqual(w.holding[0].holdKind, 'priced', 'hold is priced, beyond envelope')
  assert.strictEqual(w.holding[0].decision.hitsToDie, 1, 'one drowned hit kills at hp3')
  assert.ok(w.holding[0].decision.risk > w.holding[0].decision.exitBenefit, 'risk exceeds exit benefit')
}
// Same case through the dawn envelope (12): still priced hold.
const dawn = sealedExitWaitDecision({ hp: 3, enclosed: true, envelopeDist: 12, exitWaterEvidence: 0.4, hostiles: [{ name: 'drowned', d: 20, dy: 0, hostileClosingSpeed: 1.5 }] })
assert.strictEqual(dawn.wait, true, 'dawn exit held by priced drowned')
assert.strictEqual(dawn.holding[0].holdKind, 'priced', 'dawn hold priced beyond 12')
// Even with no sensed water / no closing yet, hp3 drowned@20 priced-waits.
assert.strictEqual(sealedExitWaitDecision({ hp: 3, enclosed: true, envelopeDist: 9, hostiles: [{ name: 'drowned', d: 20, dy: 0 }] }).wait, true, 'hp3 drowned@20 waits on lethality alone')
// Priced, not infinite: far enough away the same drowned releases.
assert.strictEqual(sealedExitWaitDecision({ hp: 3, enclosed: true, envelopeDist: 9, hostiles: [{ name: 'drowned', d: 30, dy: 0 }] }).wait, false, 'hp3 drowned@30 releases (continuous pricing)')
// Aquatic evidence is continuous: hp6 drowned@20 releases dry, holds wet.
const dry6 = sealedExitWaitDecision({ hp: 6, enclosed: true, envelopeDist: 9, exitWaterEvidence: 0, hostiles: [{ name: 'drowned', d: 20, dy: 0 }] })
const wet6 = sealedExitWaitDecision({ hp: 6, enclosed: true, envelopeDist: 9, exitWaterEvidence: 1, hostiles: [{ name: 'drowned', d: 20, dy: 0 }] })
assert.strictEqual(dry6.wait, false, 'hp6 drowned@20 dry exit releases ' + JSON.stringify(dry6.released[0].decision))
assert.strictEqual(wet6.wait, true, 'hp6 drowned@20 wet exit holds ' + JSON.stringify(wet6.holding[0].decision))
assert.ok(wet6.holding[0].decision.aquaticFactor > 1, 'aquatic factor priced')
// Full hp is not over-held by a distant drowned, wet or dry.
assert.strictEqual(sealedExitWaitDecision({ hp: 20, enclosed: true, envelopeDist: 9, exitWaterEvidence: 1, hostiles: [{ name: 'drowned', d: 20, dy: 0 }] }).wait, false, 'hp20 drowned@20 releases')
// Envelope unchanged: hp20 zombie@12 holds the dawn envelope, releases
// beyond the 9-block escape envelope on price, and releases at 20.
const z12dawn = sealedExitWaitDecision({ hp: 20, enclosed: true, envelopeDist: 12, hostiles: [{ name: 'zombie', d: 12, dy: 0 }] })
assert.strictEqual(z12dawn.wait, true, 'hp20 zombie@12 dawn envelope holds')
assert.strictEqual(z12dawn.holding[0].holdKind, 'envelope', 'zombie@12 hold is envelope kind')
assert.strictEqual(sealedExitWaitDecision({ hp: 20, enclosed: true, envelopeDist: 9, hostiles: [{ name: 'zombie', d: 12, dy: 0 }] }).wait, false, 'hp20 zombie@12 beyond escape envelope releases on price')
assert.strictEqual(sealedExitWaitDecision({ hp: 20, enclosed: true, envelopeDist: 9, hostiles: [{ name: 'zombie', d: 20, dy: 0 }] }).wait, false, 'hp20 zombie@20 releases')
// Death55/57/63 envelope shapes unchanged.
for (const [label, h, hp] of [
  ['death55', { name: 'zombie', d: 4.5, dy: 0, hostileClosingSpeed: 2.3 }, 10],
  ['death57', { name: 'skeleton', d: 5.7, dy: 0 }, 15],
  ['death63', { name: 'zombie', d: 2.0, dy: 0, hostileClosingSpeed: 2.3 }, 3.8]
]) assert.strictEqual(sealedExitWaitDecision({ hp, enclosed: true, envelopeDist: 9, hostiles: [h] }).wait, true, label + ' still waits')
// Neutral enderman release unchanged (AUDIT1855 geometry).
const neu = { name: 'enderman', d: 7.9, dy: 6, stillSecs: 600, hostileClosingSpeed: 0.1, recentDamageMs: null, gazeAlignment: 0 }
assert.strictEqual(sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 9, hostiles: [neu, { ...neu }, { ...neu }] }).wait, false, 'priced-neutral endermen still release')
assert.strictEqual(sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 9, hostiles: [{ ...neu, stillSecs: 0, hostileClosingSpeed: 3 }] }).wait, true, 'provoked enderman still holds')
// Continuous: risk rises with closing and exit water, falls with distance.
const mk = o => sealedExitHostileDecision({ hp: 3, enclosed: true, hostileName: 'drowned', hostileDist: 20, dy: 0, ...o }).risk
assert.ok(mk({ hostileClosingSpeed: 2 }) > mk({ hostileClosingSpeed: 0 }), 'closing raises risk')
assert.ok(mk({ exitWaterEvidence: 1 }) > mk({ exitWaterEvidence: 0 }), 'exit water raises drowned risk')
assert.ok(mk({ hostileDist: 12 }) > mk({ hostileDist: 20 }), 'distance lowers risk')
console.log('test-death154-sealed-exit-aquatic-eta PASS', JSON.stringify({ liveRisk: dawn.holding[0].decision.risk, benefit: dawn.holding[0].decision.exitBenefit, wet6Risk: wet6.holding[0].decision.risk, dry6Risk: dry6.released[0].decision.risk }))
