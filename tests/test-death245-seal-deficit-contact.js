// DEATH245_SEAL_DEFICIT_CONTACT_V1 (death #245, 2026-12-25 01:33 Taipei):
// dawn hp18/food5, only 4 birch planks, spider closing eta 3.1s at 8.6.
// sealBlocks>=2 priced sealing at 2.5s although 9 cells were open, digIn
// won, seal placed 0 / emergency faces=0, distance burned on relocate /
// pillar / walk-flee, then cover-first wall placing at spider contact
// 1.5 took 7.5s for faces=2 while hp16 -> 0. Seal time now prices
// material deficit (openCells - sealBlocks) and contact interruption;
// melee-contact cover-first discounts toward dig-down/flee.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH245_SEAL_DEFICIT_CONTACT_V1'), 'marker present')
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
const digInCoverFirstDecision = extract('digInCoverFirstDecision')

const base = { hp: 18, food: 5, cooked: 0, armor: 0, shield: false, weapon: false, weaponName: null, weaponDps: 1, nightExposed: false, enclosed: false, scaffold: 4, sealBlocks: 4, groundName: 'grass_block', hasPickaxe: false, openCells: 9 }
// Replay at 8.6 closing: deficit seal must not win over separation.
const replay = combatDecision({ ...base, hostiles: [{ name: 'spider', d: 8.6, dy: 0, dx: 8.6, dz: 0, los: true, closingSpeed: 2.7, hostileClosingSpeed: 2.7, stillSecs: 6, recentDamageMs: null, tod: 258 }] })
assert.notStrictEqual(replay.action, 'digIn', 'death245 replay must separate, not deficit digIn ' + JSON.stringify(replay.utilities))
assert.strictEqual(replay.sealVsFlee242.sealDeficit, 5, 'deficit priced')
assert.ok(replay.sealVsFlee242.sealSecs > 8, 'deficit seal time realistic ' + replay.sealVsFlee242.sealSecs)
// Contact 1.5 fresh damage: sealing in place must not win.
const contact = combatDecision({ ...base, hp: 16, hostiles: [{ name: 'spider', d: 1.5, dy: 0, dx: 1.5, dz: 0, los: true, closingSpeed: 0, hostileClosingSpeed: 0, stillSecs: 14, recentDamageMs: 500, tod: 558 }] })
assert.notStrictEqual(contact.action, 'digIn', 'contact deficit seal must not win ' + JSON.stringify(contact.utilities))
// Stocked bot (blocks >= open cells) keeps cheap seal pricing.
const stocked = death242SealVsFleeDecision({ hp: 18, food: 5, cooked: 0, sealBlocks: 20, openCells: 9, groundName: 'grass_block' }, { name: 'spider', d: 8.6 })
const deficit = death242SealVsFleeDecision({ hp: 18, food: 5, cooked: 0, sealBlocks: 4, openCells: 9, groundName: 'grass_block' }, { name: 'spider', d: 8.6 })
assert.ok(stocked.sealSecs < deficit.sealSecs && stocked.sealExpectedHp < deficit.sealExpectedHp, 'stocked seal cheaper ' + JSON.stringify(stocked) + ' vs ' + JSON.stringify(deficit))
// Cover-first: spider contact digs first; ranged cover-first preserved.
assert.strictEqual(digInCoverFirstDecision({ hostileName: 'spider', hostileDist: 1.5, hp: 16, blocks: 4, recentDamageMs: 500 }).action, 'digFirst', 'spider contact not cover-first wall placing')
assert.strictEqual(digInCoverFirstDecision({ hostileName: 'drowned', hostileDist: 4.2, hp: 9, blocks: 26, recentDamageMs: 2000 }).action, 'coverFirst', 'ranged cover-first preserved')
console.log('test-death245-seal-deficit-contact PASS', replay.action, JSON.stringify(replay.utilities), contact.action)
