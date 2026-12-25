// AUDIT1925_DISPLACEMENT_CLOSING_V1 + AUDIT1925_POLICY_COOL_CIRCUIT_V1
// (2026-12-17 audit-1925): sealed (26.3,61,903.5) hp3.3/food8, enderman
// stationary at dist 6.148 dy+3 for >30min, but entity.velocity reported
// phantom closing ~1.0 b/s: neutral evidence capped 0.508, sealed-exit
// risk 0.103 > benefit 0.038 held through dawn into daytime, 180s
// escape-wait-limit stair dig aborted every attempt (DEATH127
// expectedClosing 0.99, digRemaining 205-400ms), combat-interrupt
// pressure 1.38-1.76 cancelled recovery tasks. Fix: hostile closing is
// measured entity displacement toward the bot; velocity only seeds the
// first sample. Also: policy-cooled long runs and thrown
// NIGHT_SHELTER_INTERRUPT now translate to policy_deferred instead of
// ActionManager circuit failures (nightRoutine 33, gatherWood fails 3->8
// in one sealed night despite "not counted as failure" logs).
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1925_DISPLACEMENT_CLOSING_V1'), 'marker')
assert.ok(src.includes('AUDIT1925_POLICY_COOL_CIRCUIT_V1'), 'policy cool marker')
assert.ok(src.includes("if (!verified && (policyCancelled || _policyCooled)) markPolicyDefer(name)"), 'policy-cooled return marks defer')
assert.ok((src.match(/NIGHT_SHELTER_INTERRUPT'\)[^\n]*policy_deferred/g) || []).length >= 2, 'night interrupt translated at both dispatch boundaries')

// Extract hostileClosingSpeedNow with a stubbed bot global.
const segClose = src.slice(src.indexOf('function hostileClosingSpeedNow'), src.indexOf('function sealedCoverHoldDecision'))
const botStub = { entity: { position: { x: 26.3, y: 61, z: 903.5, distanceTo (p) { return Math.hypot(p.x - this.x, p.y - this.y, p.z - this.z) } } } }
const hostileClosingSpeedNow = new Function('bot', segClose + ';return hostileClosingSpeedNow')(botStub)
// Live replay: enderman at (29,64,899), phantom velocity toward bot
// ~1.0 b/s (0.05 blocks/tick), position never changes.
const ender = { id: 42, name: 'enderman', position: { x: 29, y: 64, z: 899 }, velocity: { x: -0.022, z: 0.045 } }
const first = hostileClosingSpeedNow(ender)
assert.ok(Math.abs(first) > 0.5, 'first sample seeds from velocity, got ' + first)
// Advance wall clock by stubbing Date.now through repeated calls after
// real short waits is slow; instead directly age the track.
const track = globalThis.__hostileClosingTrack
assert.ok(track && track['42'], 'track created')
track['42'].at = Date.now() - 2000
const still = hostileClosingSpeedNow(ender)
assert.ok(Math.abs(still) < 0.05, 'stationary displacement prices closing ~0 despite phantom velocity, got ' + still)
// Real charge: entity displaces 3 blocks toward the bot in 1s.
track['42'].at = Date.now() - 1000
ender.position = { x: 27.7, y: 64, z: 901.2 }
const charge = hostileClosingSpeedNow(ender)
assert.ok(charge > 1.0, 'displacement charge detected (smoothed), got ' + charge)
// Bot walking toward a stationary mob is not entity approach.
track['43'] = undefined; delete track['43']
const ender2 = { id: 43, name: 'enderman', position: { x: 29, y: 64, z: 899 }, velocity: { x: 0, z: 0 } }
hostileClosingSpeedNow(ender2)
track['43'].at = Date.now() - 1000
botStub.entity.position.x = 27.3 // bot moved 1 block closer
const botApproach = hostileClosingSpeedNow(ender2)
assert.ok(Math.abs(botApproach) < 0.05, 'bot own movement excluded, got ' + botApproach)
botStub.entity.position.x = 26.3

// Decision-level live replay with displacement closing ~0: evidence
// uncapped, sealed exit releases, dig continues, no interrupt.
const seg = src.slice(src.indexOf('function endermanNeutralDecision'), src.indexOf('function gazeAlignmentNow')) +
  src.slice(src.indexOf('function nonCombatInterruptDecision'), src.indexOf('const _hostilePrevDist')) +
  src.slice(src.indexOf('function enclosedDigHostileDecision'), src.indexOf('function ceilingSolidAbove'))
const { endermanNeutralDecision, sealedExitWaitDecision, nonCombatInterruptDecision, enclosedDigHostileDecision } =
  new Function(seg + ';return {endermanNeutralDecision, sealedExitWaitDecision, nonCombatInterruptDecision, enclosedDigHostileDecision}')()
const neu = endermanNeutralDecision({ hostileDist: 6.148, stillSecs: 1800, hostileClosingSpeed: still, recentDamageMs: null, gazeAlignment: 0 })
// AUDIT1955 contactFactor + DEATH227 approach-memory calm each cap the
// product below the old 0.85 (0.821 here); the intent is evidence far
// above the live phantom-closing cap 0.508 with a small neutral factor,
// and the sealed-exit/dig/interrupt releases below still hold.
assert.ok(neu.neutralEvidence > 0.8 && neu.factor < 0.1, 'evidence uncapped from live 0.508: ' + JSON.stringify(neu))
const pack = [0, 1, 2].map(() => ({ name: 'enderman', d: 6.148, dy: 3, stillSecs: 1800, hostileClosingSpeed: still, recentDamageMs: null, gazeAlignment: 0 }))
const wait = sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 9, hostiles: pack })
assert.strictEqual(wait.wait, false, 'sealed exit releases (live risk 0.103>0.038 held): ' + JSON.stringify(wait.holding.map(h => h.decision)))
const dig = enclosedDigHostileDecision({ hostileName: 'enderman', hostileDist: 6.148, visible: true, hp: 3.3, digRemainingMs: 250, neutralFactor: neu.factor, hostileClosingSpeed: still, dy: 3, enclosed: true })
assert.strictEqual(dig.action, 'continue', 'escape dig not aborted (live expectedClosing 0.99): ' + dig.reason)
const intr = nonCombatInterruptDecision({ skill: 'gatherWood', hostileName: 'enderman', hostileDist: 6.148, hostileCount: 3, closingSpeed: still, hostileClosingSpeed: still, hp: 3.3, canSprint: true, weapon: false, shield: false, enclosed: true, lowCover: false, los: true, stillSecs: 1800, gazeAlignment: 0, dy: 3 })
assert.strictEqual(intr.interrupt, false, 'no combat interrupt (live pressure 1.38-1.76): ' + JSON.stringify(intr))
// Provocation still restores holds: displacement charge closing, gaze,
// fresh damage, contact.
const neuCharge = endermanNeutralDecision({ hostileDist: 6.148, stillSecs: 2, hostileClosingSpeed: charge, recentDamageMs: null, gazeAlignment: 0 })
assert.ok(neuCharge.neutralEvidence < 0.2, 'charge collapses evidence: ' + JSON.stringify(neuCharge))
for (const [label, over] of [['gaze', { gazeAlignment: 0.99 }], ['damage', { recentDamageMs: 500 }], ['close', { d: 3.0 }]]) {
  const h = { ...pack[0], ...over }
  assert.strictEqual(sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 9, hostiles: [h] }).wait, true, label + ' still holds sealed exit')
}
// Zombie same geometry unchanged.
assert.strictEqual(sealedExitWaitDecision({ hp: 3.3, enclosed: true, envelopeDist: 9, hostiles: [{ name: 'zombie', d: 6.148, dy: 3, stillSecs: 1800, hostileClosingSpeed: 0 }] }).wait, true, 'zombie holds')
console.log('test-audit1925-displacement-closing PASS', JSON.stringify({ first, still, charge, evidence: neu.neutralEvidence, digContactMs: dig.contactMs, pressure: intr.pressure }))
