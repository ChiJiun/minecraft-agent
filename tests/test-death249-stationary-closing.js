// DEATH249_STATIONARY_CLOSING_EXPOSURE_V1 (death #249, 2026-12-25
// 03:15 Taipei): unarmed/unarmored craftChain stood still ~17s while a
// spider closed 20.8 -> 7.8 (closing 3.4); melee proximity pricing only
// crossed the interrupt line at 7.8, flee bought moved=2.0 /
// sepGain=-3.8, slow dig-in at contact died hp20 -> 0. Stationary work
// is now priced by time-to-contact vs dispatch+separation lead time,
// and melee flee repeats must show realized separation evidence.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH249_STATIONARY_CLOSING_EXPOSURE_V1'), 'marker present')
assert.ok(src.includes('_closing249.exposure > 0.4'), 'watchdog/reflex admission agree on lead-time exposure')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const endermanNeutralDecision = extract('endermanNeutralDecision')
const spiderNeutralDecision = extract('spiderNeutralDecision')
const rangedNoFireEvidenceDecision = extract('rangedNoFireEvidenceDecision')
const death236UnstuckYieldDecision = extract('death236UnstuckYieldDecision')
const death249StationaryClosingDecision = extract('death249StationaryClosingDecision')
const death249ContactSeparationDecision = extract('death249ContactSeparationDecision')
const nonCombatInterruptDecision = extract('nonCombatInterruptDecision')

const base = { skill: 'craftChain', hostileName: 'spider', hostileCount: 1, recentDamageMs: null, hp: 20, canSprint: true, weapon: false, shield: false, armorPoints: 0, enclosed: false, los: true, stillSecs: 5, tod: 2000, botSpeed: 0, nightExposed: false }
// Replay timeline: 20.8 closing 1.65 is watch info (outside reflex
// envelope); by 16 blocks closing ~2 the lead-time price must already
// interrupt stationary craftChain, long before the fatal 7.8.
const far = nonCombatInterruptDecision({ ...base, hostileDist: 20.8, closingSpeed: 1.65, hostileClosingSpeed: 1.65 })
assert.strictEqual(far.interrupt, false, 'outside reflex envelope stays watch ' + JSON.stringify(far))
const at16 = nonCombatInterruptDecision({ ...base, hostileDist: 16, closingSpeed: 2.0, hostileClosingSpeed: 2.0 })
assert.strictEqual(at16.interrupt, true, 'stationary craftChain interrupted at 16 closing spider ' + JSON.stringify(at16))
assert.ok(at16.closing249.ttc < at16.closing249.leadSecs, 'time-to-contact inside lead time ' + JSON.stringify(at16.closing249))
const at14 = nonCombatInterruptDecision({ ...base, hostileDist: 14, closingSpeed: 2.4, hostileClosingSpeed: 2.4 })
assert.strictEqual(at14.interrupt, true, 'still interrupted at 14 ' + JSON.stringify(at14))
// Moving body is not stationary exposure: same spider, bot sprinting.
const moving = nonCombatInterruptDecision({ ...base, skill: 'gatherWood', hostileDist: 14, closingSpeed: 2.4, hostileClosingSpeed: 2.4, botSpeed: 5 })
assert.ok(moving.closing249.exposure < at14.closing249.exposure * 0.2, 'moving body collapses stationary exposure ' + JSON.stringify(moving.closing249))
// Calm long-observed daylight spider: no closing, no interrupt.
const calm = nonCombatInterruptDecision({ ...base, hostileDist: 14, closingSpeed: 0, hostileClosingSpeed: 0, stillSecs: 120 })
assert.strictEqual(calm.interrupt, false, 'calm neutral spider is watch info ' + JSON.stringify(calm))
// Geared bot needs less lead time: exposure strictly lower.
const geared = death249StationaryClosingDecision({ hostileName: 'spider', hostileDist: 14, closingSpeed: 2.4, hostileClosingSpeed: 2.4, hp: 20, canSprint: true, weapon: true, shield: true, armorPoints: 20, los: true, botSpeed: 0 })
const naked = death249StationaryClosingDecision({ hostileName: 'spider', hostileDist: 14, closingSpeed: 2.4, hostileClosingSpeed: 2.4, hp: 20, canSprint: true, weapon: false, shield: false, armorPoints: 0, los: true, botSpeed: 0 })
assert.ok(geared.leadSecs < naked.leadSecs && geared.exposure < naked.exposure, 'geared lead time shorter ' + JSON.stringify({ geared, naked }))
// Enclosed no-LOS collapses.
const sealed = death249StationaryClosingDecision({ hostileName: 'spider', hostileDist: 10, closingSpeed: 3, hostileClosingSpeed: 3, hp: 20, canSprint: true, weapon: false, enclosed: true, los: false, botSpeed: 0 })
assert.ok(sealed.exposure < 0.15, 'sealed no-LOS collapses ' + JSON.stringify(sealed))
// Contact separation evidence: flee bout moved 2.0 sepGain -3.8 prices
// plain flee down, barrier/pillar up; no evidence collapses.
const contact = death249ContactSeparationDecision({ hp: 20, fleeNoProgress: 0.31, fleeSepGain: -3.8 }, { name: 'spider', d: 3.5, los: true })
assert.ok(contact.fleePenalty > 0.15 && contact.barrierBonus > 0.08 && contact.pillarBonus > 0.1, 'no-separation flee evidence priced ' + JSON.stringify(contact))
const clean = death249ContactSeparationDecision({ hp: 20, fleeNoProgress: 0, fleeSepGain: 0 }, { name: 'spider', d: 3.5, los: true })
assert.strictEqual(clean.exposure, 0, 'no evidence no penalty')
const ranged = death249ContactSeparationDecision({ hp: 20, fleeNoProgress: 2, fleeSepGain: -3 }, { name: 'skeleton', d: 3.5, los: true })
assert.strictEqual(ranged.exposure, 0, 'ranged owned by DEATH248')
console.log('test-death249-stationary-closing PASS', JSON.stringify({ at16: at16.pressure, closing249: at16.closing249, contact }))
