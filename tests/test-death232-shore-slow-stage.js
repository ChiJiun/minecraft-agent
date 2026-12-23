// DEATH232_SHORE_SLOW_STAGE_CONTACT_V1 (2026-12-23 death #232): contact
// check ran once after the stalled shore swim (drowned 7.8, no damage),
// then pillar/place/hand-dig ran ~12s unrepriced while the drowned
// closed to 2.2 and hit hp18->15.5; knockback targeted a far drowned
// at 11.1, no swing reached the contact attacker, hp15.5->0.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const src = fs.readFileSync(_p.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('DEATH232_SHORE_SLOW_STAGE_CONTACT_V1'), 'marker')
for (const stage of ['pillar', 'placeSteps', 'digShore', 'afterDig']) assert.ok(src.includes(`shoreSlowStageContact232(land,`) && src.includes(`'${stage}'`), 'stage wiring ' + stage)
assert.ok(src.includes('nearestHostile(6)'), 'knockback re-acquires contact attacker')
function extract (name, next) {
  const a = src.indexOf('function ' + name); const b = src.indexOf(next, a)
  assert.ok(a > 0 && b > a, name + ' extract')
  return eval('(' + src.slice(a, b).trim().replace('function ' + name, 'function') + ')')
}
const hostile = extract('waterEscapeHostileDecision', '// DEATH232_SHORE_SLOW_STAGE')
const stage = extract('death232ShoreSlowStageDecision', 'async function shoreSlowStageContact232')
function replay (h, stageMs) {
  const dec = hostile(h)
  return stage({ hostileDist: h.hostileDist, closingSpeed: h.closingSpeed, damageFresh: dec.damageFresh, escapeScore: dec.escapeScore, digScore: dec.digScore, noFireEvidence: dec.noFireEvidence, stageMs })
}
// Death replay before pillar (~16:54:47Z): drowned 7.8 closing ~1.14, hp18, no damage yet.
const beforePillar = replay({ hostileName: 'drowned', hostileDist: 7.8, closingSpeed: 1.14, recentDamageMs: null, hp: 18, oxygen: 20, obsSecs: 5, los: true }, 6000)
assert.strictEqual(beforePillar.action, 'knockback', 'closing drowned reprices before pillar: ' + beforePillar.reason)
// Death replay before hand dig (~16:54:59Z): drowned 3.0, hp18, no hit landed yet.
const beforeDig = replay({ hostileName: 'drowned', hostileDist: 3.0, closingSpeed: 0.3, recentDamageMs: null, hp: 18, oxygen: 20, obsSecs: 17, los: true }, 9000)
assert.strictEqual(beforeDig.action, 'knockback', 'contact-range drowned beats hand dig: ' + beforeDig.reason)
// Calm neutral enderman 6.5 (DEATH135 case) keeps slow stages.
const calm = replay({ hostileName: 'enderman', hostileDist: 6.5, neutralFactor: 0.1, closingSpeed: 0, recentDamageMs: null, hp: 18, oxygen: 20, obsSecs: 120, los: true }, 9000)
assert.strictEqual(calm.action, 'continue', 'calm enderman does not abort dig: ' + calm.reason)
// Far ranged drowned 11.1, no damage, slow closing: dig continues (no far-target knockback).
const far = replay({ hostileName: 'drowned', hostileDist: 11.1, closingSpeed: 0.5, recentDamageMs: null, hp: 18, oxygen: 20, obsSecs: 3, los: true }, 9000)
assert.strictEqual(far.action, 'continue', 'far no-fire ranged keeps dig: ' + far.reason)
// Sealed-pocket skeleton 4.2 long no-fire (AUDIT2125) keeps committed dig.
const pocket = replay({ hostileName: 'skeleton', hostileDist: 4.2, closingSpeed: 0, recentDamageMs: null, hp: 10, oxygen: 20, obsSecs: 3600, los: false, enclosed: true }, 9000)
assert.strictEqual(pocket.action, 'continue', 'no-fire pocket dig preserved: ' + pocket.reason)
// Fresh contact damage always reprices to knockback.
const hit = replay({ hostileName: 'drowned', hostileDist: 2.2, closingSpeed: 0.5, recentDamageMs: 500, hp: 15.5, oxygen: 20, obsSecs: 20, los: true }, 6000)
assert.strictEqual(hit.action, 'knockback', 'fresh hit knockback: ' + hit.reason)
console.log('test-death232-shore-slow-stage PASS', beforePillar.reason, '|', beforeDig.reason)
