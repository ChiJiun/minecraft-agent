// DEATH251_EXPOSED_DEFER_DIG_VIGILANCE_V1 (death #251, 2026-12-25):
// hp6.3/food5 unarmed, skeleton 11.6, ~70s exposed policy_deferred with
// watch winning; barrier 0/2, emergencyHole unsealed, material dig had
// no hostile abort (8-block vigilance scan + __inCombatReflex
// suppression) while skeleton closed 8.2 -> 1.8 shooting hp6.3 -> 0.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH251_EXPOSED_DEFER_DIG_VIGILANCE_V1'), 'marker present')
assert.ok(src.includes('aborting exposed dig mid-block'), 'vigilance abort wired')
assert.ok(src.includes('barrier before slow dig'), 'emergencyHole barrier-first wired')
assert.ok(src.includes('not queuing another exposed material dig'), 'material dig abort evidence wired')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const surroundScore = extract('surroundScore')
const MOB_STATS = { zombie: { hp: 20, dmg: 3, interval: 1 }, skeleton: { hp: 20, dmg: 3, interval: 1.6 }, creeper: { hp: 20, dmg: 20, interval: 1.5 }, enderman: { hp: 40, dmg: 7, interval: 1 }, spider: { hp: 16, dmg: 2, interval: 0.8 }, phantom: { hp: 20, dmg: 4, interval: 1.6 }, witch: { hp: 26, dmg: 4, interval: 1.5 }, pillager: { hp: 24, dmg: 4, interval: 1.6 } }
const combatWinChance = extract('combatWinChance')
const hostileObservationInfo = extract('hostileObservationInfo')
const threatScoreDecision = extract('threatScoreDecision')
const watchClosingDecision = extract('watchClosingDecision')
const endermanNeutralDecision = extract('endermanNeutralDecision')
const spiderNeutralDecision = extract('spiderNeutralDecision')
const death238RangedApproachDecision = extract('death238RangedApproachDecision')
const death240SealExposureDecision = extract('death240SealExposureDecision')
const death242SealVsFleeDecision = extract('death242SealVsFleeDecision')
const death244WitchMagicDecision = extract('death244WitchMagicDecision')
const death248SwitchCommitDecision = extract('death248SwitchCommitDecision')
const death249ContactSeparationDecision = extract('death249ContactSeparationDecision')
const death250ShelterGapDecision = extract('death250ShelterGapDecision')
const death251DigExposureDecision = extract('death251DigExposureDecision')
const combatDecision = extract('combatDecision')

const base = { hp: 6.3, food: 5, sealBlocks: 4, exposedDeferSecs: 70, exposedDeferCount: 5 }
const watch = death251DigExposureDecision(base, { name: 'skeleton', d: 11.6, closingSpeed: 0.7, los: true, recentDamageMs: null })
assert.ok(watch.exposure > 0.4 && watch.barrierFirst, 'exposed defer prices barrier first ' + JSON.stringify(watch))
// Replay combat decision: watch must not win after accumulated deferral.
const replay = combatDecision({ hp: 6.3, food: 5, cooked: 0, armor: 0, shield: false, weapon: false, weaponName: null, weaponDps: 1, nightExposed: false, enclosed: false, coverValue: 0, openCells: 9, scaffold: 4, sealBlocks: 4, exposedDeferSecs: 70, exposedDeferCount: 5, groundName: 'grass_block', hasPickaxe: false, hostiles: [{ name: 'skeleton', d: 11.6, dy: 0, dx: 11.6, dz: 0, los: true, closingSpeed: 0.7, stillSecs: 70, recentDamageMs: null }] })
assert.notStrictEqual(replay.action, 'watch', 'accumulated exposed defer must not watch ' + JSON.stringify(replay.utilities))
assert.ok(Math.max(replay.utilities.barrierFlee, replay.utilities.digIn, replay.utilities.flee) > replay.utilities.watch, 'barrier/dig/flee beats watch ' + JSON.stringify(replay.utilities))
// In-dig abort: closing skeleton, slow remaining dig; and fresh-hit contact.
const abort1 = death251DigExposureDecision({ ...base, digRemainingSec: 17 }, { name: 'skeleton', d: 8.2, closingSpeed: 1.2, los: true, recentDamageMs: null })
assert.ok(abort1.abortDig, 'slow dig under closing skeleton aborts ' + JSON.stringify(abort1))
const abort2 = death251DigExposureDecision({ ...base, hp: 3.3, digRemainingSec: 4 }, { name: 'skeleton', d: 2.9, closingSpeed: 0.5, los: true, recentDamageMs: 1000 })
assert.ok(abort2.abortDig, 'fresh-hit contact dig aborts ' + JSON.stringify(abort2))
// Collapses: enclosed no-hit (AUDIT2125), geared full-hp brief defer, far melee.
const enc = death251DigExposureDecision({ hp: 10, food: 0, enclosed: true, digRemainingSec: 30, exposedDeferSecs: 70 }, { name: 'skeleton', d: 6, closingSpeed: 0, los: false, recentDamageMs: null })
assert.ok(!enc.abortDig && enc.exposure < 0.2, 'enclosed no-fire dig continues ' + JSON.stringify(enc))
const geared = death251DigExposureDecision({ hp: 20, food: 18, armor: 4, shield: true, weaponName: 'iron_sword', sealBlocks: 8, exposedDeferSecs: 5, exposedDeferCount: 1 }, { name: 'skeleton', d: 11.6, closingSpeed: 0, los: true, recentDamageMs: null })
assert.ok(geared.exposure < watch.exposure * 0.35 && !geared.barrierFirst, 'geared brief defer collapses ' + JSON.stringify(geared))
const farMelee = death251DigExposureDecision({ ...base, digRemainingSec: 17 }, { name: 'zombie', d: 12, closingSpeed: 0, los: true, recentDamageMs: null })
assert.ok(!farMelee.abortDig && farMelee.exposure < 0.05, 'far melee slow dig continues ' + JSON.stringify(farMelee))
// Defer evidence compounds.
const d0 = death251DigExposureDecision({ ...base, exposedDeferSecs: 0, exposedDeferCount: 0 }, { name: 'skeleton', d: 11.6, closingSpeed: 0, los: true, recentDamageMs: null })
assert.ok(watch.exposure > d0.exposure, 'defer evidence compounds ' + d0.exposure + ' -> ' + watch.exposure)
console.log('test-death251-exposed-defer-dig PASS', JSON.stringify({ action: replay.action, utilities: replay.utilities, defer251: replay.defer251 }))
