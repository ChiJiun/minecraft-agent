// DEATH244_WITCH_MAGIC_ENVELOPE_V1 (death #244, 2026-12-25): hp9, no
// armor, no carried food, witch 9.9 blocks LOS priced as melee:
// threat 0.006, watch won, flee policy-deferred 240s cooling,
// position unmoved, splash potions hp9->0 in ~32s. Witch is ranged
// magic (potion envelope ~10, armor/shield weak vs magic/splash);
// envelope+LOS+fresh damage+vulnerability+defer evidence price
// flee/barrier/digIn over watch continuously.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH244_WITCH_MAGIC_ENVELOPE_V1'), 'marker present')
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
const combatDecision = extract('combatDecision')

// Replay: hp9/food11/cooked0/armor0, witch 9.9 LOS, fresh damage.
const replay = combatDecision({ hp: 9, food: 11, cooked: 0, armor: 0, shield: false, weapon: true, weaponName: 'stone_sword', weaponDps: 5, nightExposed: false, enclosed: false, scaffold: 5, sealBlocks: 5, groundName: 'stone', hasPickaxe: true, hostiles: [{ name: 'witch', d: 9.9, dy: 0, dx: 9.9, dz: 0, los: true, closingSpeed: 0, stillSecs: 5, recentDamageMs: 1000 }] })
assert.ok(['flee', 'barrierFlee', 'digIn'].includes(replay.action), 'death244 replay must separate/seal, not watch ' + JSON.stringify(replay.utilities))
assert.ok(replay.threat.score > 0.3, 'witch threat priced as ranged magic ' + replay.threat.score)
assert.ok(replay.witch244.exposure > 0.5, 'witch exposure priced ' + JSON.stringify(replay.witch244))
// Even before first potion lands (no fresh damage), envelope+LOS+low hp must not watch-defer.
const preHit = combatDecision({ hp: 9, food: 11, cooked: 0, armor: 0, shield: false, weapon: true, weaponName: 'stone_sword', weaponDps: 5, nightExposed: false, enclosed: false, scaffold: 5, sealBlocks: 5, groundName: 'stone', hasPickaxe: true, hostiles: [{ name: 'witch', d: 9.9, dy: 0, dx: 9.9, dz: 0, los: true, closingSpeed: 0, stillSecs: 2, recentDamageMs: null }] })
assert.notStrictEqual(preHit.action, 'watch', 'pre-hit envelope witch not watch ' + JSON.stringify(preHit.utilities))
// Defer/no-progress evidence compounds exposure.
const d0 = death244WitchMagicDecision({ hp: 9, food: 11, cooked: 0, armor: 0, fleeNoProgress: 0 }, { name: 'witch', d: 9.5, los: true, recentDamageMs: 1000 })
const d3 = death244WitchMagicDecision({ hp: 9, food: 11, cooked: 0, armor: 0, fleeNoProgress: 3 }, { name: 'witch', d: 9.5, los: true, recentDamageMs: 1000 })
assert.ok(d3.exposure > d0.exposure, 'defer evidence compounds ' + d0.exposure + ' -> ' + d3.exposure)
// Far witch outside envelope / no LOS sealed: exposure collapses, watch allowed.
const far = death244WitchMagicDecision({ hp: 20, food: 20, cooked: 2, armor: 4, shield: true }, { name: 'witch', d: 20, los: true, stillSecs: 120, recentDamageMs: null })
assert.ok(far.exposure < 0.05, 'far witch low exposure ' + JSON.stringify(far))
const sealed = death244WitchMagicDecision({ hp: 20, food: 20, cooked: 2, armor: 0, enclosed: true }, { name: 'witch', d: 9, los: false, stillSecs: 120, recentDamageMs: null })
assert.ok(sealed.exposure < d0.exposure * 0.2, 'sealed no-LOS witch discounted ' + JSON.stringify(sealed))
// Armor helps far less vs witch than vs skeleton (magic bypass).
const tWitchArmor = threatScoreDecision({ hp: 20, food: 20, armor: 4, shield: true }, { name: 'witch', d: 9, los: true })
const tWitchBare = threatScoreDecision({ hp: 20, food: 20, armor: 0, shield: false }, { name: 'witch', d: 9, los: true })
assert.ok(tWitchArmor.score > tWitchBare.score * 0.6, 'armor weak vs magic ' + tWitchBare.score + ' -> ' + tWitchArmor.score)
console.log('test-death244-witch-magic PASS', replay.action, JSON.stringify(replay.utilities))
