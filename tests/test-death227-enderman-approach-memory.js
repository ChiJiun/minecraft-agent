// DEATH227_ENDERMAN_APPROACH_MEMORY_V1 + DEATH227_CONTACT_WATCH_V1
// (death #227, 2026-12-23 21:15 Taipei): enderman closed to 1.0 blocks
// (closing 2.9, neutralEvidence 0.191) interrupting craftChain, then
// teleported away; instantaneous closing went negative, evidence
// rebuilt, fleeOrFight priced watch/no-action (240s cooling), mineIron
// resumed at the same spot, enderman teleported back to 1.9 and killed
// hp20 -> 0 during a slow dig-in seal. Teleport-away after a contact
// approach is the aggro pattern: decayed peak approach memory keeps
// provocation evidence collapsed. Contact inside melee reach is watch
// urgency even on a zero/negative closing tick. Stationary contact
// neutral (AUDIT1955) records no approach and still builds evidence.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
globalThis.death238RangedApproachDecision = require('./harness/extract').globalDecl('death238RangedApproachDecision') // test harness: bot.js helper the extracted code calls
assert.ok(src.includes('DEATH227_ENDERMAN_APPROACH_MEMORY_V1'), 'marker present')
assert.ok(src.includes('DEATH227_CONTACT_WATCH_V1'), 'contact marker present')
assert.ok(src.includes('hostileApproachMemoryNow'), 'memory reader wired')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const endermanNeutralDecision = extract('endermanNeutralDecision')
const watchClosingDecision = extract('watchClosingDecision')
const surroundScore = extract('surroundScore')
const MOB_STATS = { zombie: { hp: 20, dmg: 3, interval: 1 }, skeleton: { hp: 20, dmg: 3, interval: 1.6 }, creeper: { hp: 20, dmg: 20, interval: 1.5 }, enderman: { hp: 40, dmg: 7, interval: 1 } }
const combatWinChance = extract('combatWinChance')
const hostileObservationInfo = extract('hostileObservationInfo')
const threatScoreDecision = extract('threatScoreDecision')
const combatDecision = extract('combatDecision')

// Teleport-away replay: long observed, now 8.7 blocks and moving away
// (closing -0.9, as logged 13:15:48Z) but with a fresh contact
// approach peak. Evidence must stay collapsed, not rebuild to neutral.
const aggro = endermanNeutralDecision({ hostileDist: 8.7, stillSecs: 600, hostileClosingSpeed: -0.9, approachMemory: 2.6, recentDamageMs: null, gazeAlignment: 0 })
assert.ok(aggro.neutralEvidence < 0.1, 'approach memory collapses evidence ' + JSON.stringify(aggro))
assert.ok(aggro.factor > 0.7, 'factor stays high ' + JSON.stringify(aggro))
// Same geometry with no approach history: neutral evidence builds.
const calm = endermanNeutralDecision({ hostileDist: 8.7, stillSecs: 600, hostileClosingSpeed: -0.9, approachMemory: 0, recentDamageMs: null, gazeAlignment: 0 })
assert.ok(calm.neutralEvidence > 0.65, 'no approach history stays neutral ' + JSON.stringify(calm))
// AUDIT1955 preserved: stationary contact neutral, no approach recorded.
const contactNeutral = endermanNeutralDecision({ hostileDist: 2.0, stillSecs: 600, hostileClosingSpeed: 0, approachMemory: 0, recentDamageMs: null, gazeAlignment: 0 })
assert.ok(contactNeutral.neutralEvidence > 0.65, 'stationary contact neutral preserved ' + JSON.stringify(contactNeutral))
// Decayed memory releases continuously (peak 2.6 after ~45s at tau 15
// is ~0.13): evidence largely rebuilt.
const decayed = endermanNeutralDecision({ hostileDist: 8.7, stillSecs: 600, hostileClosingSpeed: 0, approachMemory: 0.13, recentDamageMs: null, gazeAlignment: 0 })
assert.ok(decayed.neutralEvidence > 0.5, 'decayed memory releases ' + JSON.stringify(decayed))

// Contact watch: enderman at 1.0 blocks on a negative closing tick,
// enclosed underground but with LOS (mob inside, walls do not absorb),
// shield + stone sword, food 6 (death227 state) must act, not watch
// no-action beside it.
const contact = watchClosingDecision({ name: 'enderman', dist: 1.0, closingSpeed: -0.9, stillSecs: 600, los: true, armor: 0, shield: true, weapon: true, hp: 20, food: 6, enclosed: true, cooldownSecs: 999, neutralFactor: aggro.factor })
assert.strictEqual(contact.act, true, 'contact watch acts ' + JSON.stringify(contact))
assert.ok(contact.contactUrgency > 0.8, 'contact urgency priced ' + JSON.stringify(contact))
// Long-observed neutral at contact (factor near 0) is discounted.
const neutralContact = watchClosingDecision({ name: 'enderman', dist: 2.0, closingSpeed: 0, stillSecs: 600, los: true, armor: 0, shield: true, weapon: true, hp: 20, food: 20, enclosed: false, cooldownSecs: 999, neutralFactor: contactNeutral.factor })
assert.strictEqual(neutralContact.act, false, 'neutral contact watch preserved ' + JSON.stringify(neutralContact))
// Preserved watch: retreating mob at range, no-LOS enclosed mob.
assert.strictEqual(watchClosingDecision({ name: 'zombie', dist: 9, closingSpeed: -2, stillSecs: 0, los: true, armor: 0, shield: false, weapon: false, hp: 20, food: 20, cooldownSecs: 999 }).act, false, 'retreating watch preserved')
assert.strictEqual(watchClosingDecision({ name: 'zombie', dist: 7.4, closingSpeed: 0, stillSecs: 0, los: false, armor: 0, shield: false, weapon: false, hp: 20, food: 20, enclosed: true, cooldownSecs: 999 }).act, false, 'no-LOS enclosed watch preserved')

// Combat decision replay at the teleport-away moment: with approach
// memory the verdict must not be watch; without it, watch is allowed.
const base = { hp: 20, food: 6, armor: 0, shield: true, weapon: true, weaponName: 'stone_sword', weaponDps: 5, cooked: 0, nightExposed: false, enclosed: true, scaffold: 184 }
const replay = combatDecision({ ...base, hostiles: [{ name: 'enderman', d: 8.7, dy: 0, dx: 8, dz: 3, los: true, closingSpeed: -0.9, hostileClosingSpeed: -0.9, stillSecs: 600, approachMemory: 2.6, gazeAlignment: 0 }] })
assert.notStrictEqual(replay.action, 'watch', 'aggro memory must not watch ' + JSON.stringify(replay.utilities))
const replayCalm = combatDecision({ ...base, hostiles: [{ name: 'enderman', d: 8.7, dy: 0, dx: 8, dz: 3, los: true, closingSpeed: -0.9, hostileClosingSpeed: -0.9, stillSecs: 600, approachMemory: 0, gazeAlignment: 0 }] })
assert.strictEqual(replayCalm.action, 'watch', 'calm enderman still watch ' + JSON.stringify(replayCalm.utilities))
console.log('test-death227-enderman-approach-memory PASS', JSON.stringify({ aggro: aggro.neutralEvidence, calm: calm.neutralEvidence, contact: contact.score, replay: replay.action, replayCalm: replayCalm.action }))
