// AUDIT1855_NEUTRAL_SEALED_EXIT_V1 (2026-12-17 audit-1855): hp3.3/food9
// sealed at (25.3,58,902.5) >1 game day in daylight, three endermen
// ~7.9 blocks away on the surface (dy+6), long-observed neutral
// (evidence 0.875, own closing 0.1-0.2). Event bus/shelter-exit priced
// them neutral, but dawnExitWait (x32), escapeIfEnclosed wait (x23),
// unstuckMove manual escape (x17), DEATH127 dig abort (contactMs 2761
// assumed 2.2 b/s chase, digRemainingMs 239) and combat-interrupt
// pressure (0.837-0.988: teleport proximity saturated, pack count full,
// vulnerability ~1.8, no sealed discount without 2-high lowCover) all
// priced a provoked attacker. Fix: sealedExitWaitDecision prices
// neutral evidence + own closing + sealed dy for every exit guard;
// non-enderman hostiles keep aggro-by-mechanism envelope waits
// (death55/57/63); dig contact time uses actual/prior closing scaled
// by neutral factor; interrupt pack/sealed pricing carries evidence.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1855_NEUTRAL_SEALED_EXIT_V1'), 'marker')
assert.ok(src.includes('sealedExitThreatNow(24, 12)'), 'dawn exit inputs priced (DEATH154 scan, envelope 12)')
assert.ok(src.includes('sealedExitThreatNow(24, 9)'), 'escape/unstuck guards priced (DEATH154 scan, envelope 9)')
assert.ok(src.includes('_encDec.neutralRelease'), 'dig vigilance neutral release wired')
assert.ok(src.includes('sealedNeutralFactor'), 'interrupt sealed neutral pricing wired')
const seg = src.slice(src.indexOf('function endermanNeutralDecision'), src.indexOf('function gazeAlignmentNow')) +
  src.slice(src.indexOf('function nonCombatInterruptDecision'), src.indexOf('const _hostilePrevDist')) +
  src.slice(src.indexOf('function enclosedDigHostileDecision'), src.indexOf('function ceilingSolidAbove'))
const { endermanNeutralDecision, sealedExitHostileDecision, sealedExitWaitDecision, nonCombatInterruptDecision, enclosedDigHostileDecision } =
  new Function(seg + ';return {endermanNeutralDecision, sealedExitHostileDecision, sealedExitWaitDecision, nonCombatInterruptDecision, enclosedDigHostileDecision}')()

// Live replay geometry: hp3.3, sealed, enderman 7.9, dy+6, still long,
// own closing 0.1, no gaze/damage. Evidence as logged (~0.875).
const liveHostile = { name: 'enderman', d: 7.9, dy: 6, stillSecs: 600, hostileClosingSpeed: 0.1, recentDamageMs: null, gazeAlignment: 0 }
const neu = endermanNeutralDecision({ hostileDist: 7.9, stillSecs: 600, hostileClosingSpeed: 0.1, recentDamageMs: null, gazeAlignment: 0 })
assert.ok(neu.neutralEvidence > 0.8, 'live neutral evidence ' + JSON.stringify(neu))
const pack = [liveHostile, { ...liveHostile }, { ...liveHostile }, { ...liveHostile, d: 12.8 }]
const dawn = sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 12, hostiles: pack })
assert.strictEqual(dawn.wait, false, 'dawn exit released for priced-neutral pack ' + JSON.stringify(dawn.holding.map(h => h.decision)))
assert.strictEqual(dawn.released.length, 4, 'all four endermen released')
const esc = sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 9, hostiles: pack.slice(0, 3) })
assert.strictEqual(esc.wait, false, 'escape/unstuck wait released')
// Digging out past them: contact time from actual closing, not 2.2 b/s.
const dig = enclosedDigHostileDecision({ hostileName: 'enderman', hostileDist: 7.87, visible: true, hp: 3.3, digRemainingMs: 239, neutralFactor: neu.factor, hostileClosingSpeed: 0.1, dy: 6, enclosed: true })
assert.strictEqual(dig.action, 'continue', 'escape dig not aborted at 239ms remaining ' + dig.reason)
assert.ok(dig.contactMs > 10000, 'contact time priced from neutral closing ' + dig.reason)
assert.strictEqual(dig.neutralRelease, true, 'dig not handed to reflex')
// Combat interrupt: sealed neutral pack at hp3.3 no longer interrupts
// escape/leaveShelter work (live pressure was 0.837-0.988).
// AUDIT0425: escapeEnclosed itself is now watchdog-exempt like unstuck;
// pressure pricing asserted on leaveShelter, dig abort via enclosedDigHostileDecision.
const intr = nonCombatInterruptDecision({ skill: 'leaveShelter', hostileName: 'enderman', hostileDist: 7.9, hostileCount: 3, closingSpeed: 0.1, hostileClosingSpeed: 0.1, hp: 3.3, canSprint: true, weapon: false, shield: false, enclosed: true, lowCover: false, los: true, stillSecs: 600, gazeAlignment: 0, dy: 6 })
assert.strictEqual(intr.interrupt, false, 'sealed neutral enderman does not interrupt escape ' + JSON.stringify(intr))
assert.ok(intr.pressure < 0.2, 'pressure collapsed from live 0.988: ' + intr.pressure)
// Evidence-dip replay (factor ~0.27 was swamped live): still no interrupt.
const dip = nonCombatInterruptDecision({ skill: 'leaveShelter', hostileName: 'enderman', hostileDist: 7.9, hostileCount: 3, closingSpeed: 0.1, hostileClosingSpeed: 0.1, hp: 3.3, canSprint: true, weapon: false, shield: false, enclosed: true, lowCover: false, los: true, stillSecs: 20, gazeAlignment: 0, dy: 6 })
assert.strictEqual(dip.interrupt, false, 'evidence dip sealed dy+6 does not interrupt ' + JSON.stringify(dip))

// Provocation restores every hold: fresh / gaze / damage / fast closing / contact.
for (const [label, over] of [
  ['fresh', { stillSecs: 0 }],
  ['gaze', { gazeAlignment: 0.99 }],
  ['damage', { recentDamageMs: 500 }],
  ['closing-fast', { hostileClosingSpeed: 3.0 }],
  ['close-fresh', { d: 3.0, stillSecs: 0 }] // AUDIT1955 long no-hit contact is neutral evidence, fresh contact holds
]) {
  const h = { ...liveHostile, ...over }
  const w = sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 12, hostiles: [h, { ...h }, { ...h }] })
  assert.strictEqual(w.wait, true, label + ' enderman holds sealed exit ' + JSON.stringify(w.holding.map(x => x.decision.risk)))
  const n = endermanNeutralDecision({ hostileDist: h.d, stillSecs: h.stillSecs, hostileClosingSpeed: h.hostileClosingSpeed, recentDamageMs: h.recentDamageMs, gazeAlignment: h.gazeAlignment })
  const d2 = enclosedDigHostileDecision({ hostileName: 'enderman', hostileDist: h.d, visible: true, hp: 3.3, digRemainingMs: 239, neutralFactor: n.factor, hostileClosingSpeed: h.hostileClosingSpeed, dy: 6, enclosed: true })
  assert.strictEqual(d2.action, 'abort', label + ' enderman aborts dig ' + d2.reason)
  assert.strictEqual(d2.neutralRelease, false, label + ' no neutral dig release')
  const i2 = nonCombatInterruptDecision({ skill: 'leaveShelter', hostileName: 'enderman', hostileDist: h.d, hostileCount: 3, closingSpeed: h.hostileClosingSpeed, hostileClosingSpeed: h.hostileClosingSpeed, hp: 3.3, canSprint: true, weapon: false, shield: false, enclosed: true, lowCover: false, los: true, stillSecs: h.stillSecs, gazeAlignment: h.gazeAlignment, recentDamageMs: h.recentDamageMs, dy: 6 })
  assert.strictEqual(i2.interrupt, true, label + ' enderman interrupts ' + JSON.stringify(i2))
}
// Zombie, same geometry: aggro-by-mechanism, every guard still waits/aborts.
const zom = { name: 'zombie', d: 7.9, dy: 6, stillSecs: 600, hostileClosingSpeed: 0.1, recentDamageMs: null, gazeAlignment: 0 }
assert.strictEqual(sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 12, hostiles: [zom] }).wait, true, 'zombie same geometry holds dawn exit')
assert.strictEqual(sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 9, hostiles: [zom] }).wait, true, 'zombie holds escape wait')
assert.strictEqual(enclosedDigHostileDecision({ hostileName: 'zombie', hostileDist: 7.9, visible: true, hp: 3.3, digRemainingMs: 239, dy: 6, enclosed: true }).action, 'abort', 'zombie aborts dig (DEATH127 pricing)')
assert.strictEqual(nonCombatInterruptDecision({ skill: 'gatherWood', hostileName: 'zombie', hostileDist: 7.9, closingSpeed: 2.2, hostileClosingSpeed: 2.2, hp: 3.3, canSprint: true, weapon: false, los: true, enclosed: false, dy: 0 }).interrupt, true, 'closing zombie interrupts in the open (sealed melee hold AUDIT0955 unchanged)')
// Death55/57/63 shapes unchanged: zombie 4.5 sealed hp10, skeleton 5.7
// sealed hp15, zombie 2.0 at dawn hp3.8 all hold.
for (const [label, h, hp] of [
  ['death55', { name: 'zombie', d: 4.5, dy: 0, stillSecs: 0, hostileClosingSpeed: 2.3 }, 10],
  ['death57', { name: 'skeleton', d: 5.7, dy: 0, stillSecs: 0, hostileClosingSpeed: 0 }, 15],
  ['death63', { name: 'zombie', d: 2.0, dy: 0, stillSecs: 0, hostileClosingSpeed: 2.3 }, 3.8]
]) assert.strictEqual(sealedExitWaitDecision({ hp, enclosed: true, envelopeDist: 12, hostiles: [h] }).wait, true, label + ' still waits')
// Mixed pack: neutral enderman released, zombie behind it still holds.
const mixed = sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 12, hostiles: [liveHostile, { ...zom, d: 8.5 }] })
assert.strictEqual(mixed.wait, true, 'zombie behind neutral enderman holds')
assert.strictEqual(mixed.holding[0].name, 'zombie', 'holding hostile is the zombie')
// Continuous pricing: risk falls with stillness/separation, rises with closing.
const mk = o => sealedExitHostileDecision({ hp: 3.3, enclosed: true, hostileName: 'enderman', hostileDist: 7.9, dy: 6, stillSecs: 600, hostileClosingSpeed: 0.1, gazeAlignment: 0, ...o }).risk
assert.ok(mk({ stillSecs: 5 }) > mk({ stillSecs: 600 }), 'stillness evidence lowers risk')
assert.ok(mk({ dy: 0 }) > mk({ dy: 6 }), 'sealed vertical separation lowers risk')
assert.ok(mk({ hostileClosingSpeed: 2 }) > mk({ hostileClosingSpeed: 0.1 }), 'own closing raises risk')
console.log('test-audit1855-neutral-sealed-exit PASS', JSON.stringify({ evidence: neu.neutralEvidence, dawnRisk: dawn.released[0].decision.risk, digContactMs: dig.contactMs, interruptPressure: intr.pressure, dipPressure: dip.pressure }))
