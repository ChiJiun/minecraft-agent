// DEATH250_SHELTER_GAP_HIT_EVIDENCE_V1 (death #250, 2026-12-25
// 03:33 Taipei): verified shelter sheltered=true cover=0.813 placing 0,
// skeleton 6.8 firing line, position unmoved, goal oscillated
// shelter/dawn-wait/flee/returnBase ~52s, hp5.5 -> 2.5 -> 0.
// Landed hits invalidate sheltered; watch/dawn oscillation inside the
// ranged envelope is priced exposure, digIn/barrier commit wins.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH250_SHELTER_GAP_HIT_EVIDENCE_V1'), 'marker present')
assert.ok(src.includes('sheltered invalidated by landed hits'), 'flee branch commits on hit evidence')
assert.ok(src.includes('__shelterGapCommitUntil'), 'digIn enclosed shortcut bypass wired')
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
const combatDecision = extract('combatDecision')

// Replay: hp5.5 food9 empty, enclosed cover0.813, skeleton 6.8 fresh hit.
const replay = combatDecision({ hp: 5.5, food: 9, cooked: 0, armor: 0, shield: false, weapon: false, weaponName: null, weaponDps: 1, nightExposed: false, enclosed: true, coverValue: 0.813, openCells: 2, shelterGapAttempts: 1, scaffold: 0, sealBlocks: 0, groundName: 'stone', hasPickaxe: false, hostiles: [{ name: 'skeleton', d: 6.8, dy: 0, dx: 6.8, dz: 0, los: false, closingSpeed: 0, stillSecs: 30, recentDamageMs: 500 }] })
assert.notStrictEqual(replay.action, 'watch', 'shot-through shelter must not watch ' + JSON.stringify(replay.utilities))
assert.ok(replay.gap250.commit, 'hit evidence commits seal/dig ' + JSON.stringify(replay.gap250))
assert.ok(replay.utilities.digIn > replay.utilities.watch, 'digIn beats watch ' + JSON.stringify(replay.utilities))
// Truly sealed, no hits: exposure collapses, no commit.
const sealed = death250ShelterGapDecision({ hp: 20, enclosed: true, coverValue: 1, openCells: 0, shelterGapAttempts: 0 }, { name: 'skeleton', d: 8, recentDamageMs: null })
assert.ok(sealed.exposure < 0.1 && !sealed.commit, 'sealed no-hit collapses ' + JSON.stringify(sealed))
// Failed seal attempts compound.
const a0 = death250ShelterGapDecision({ hp: 5.5, enclosed: true, coverValue: 0.813, openCells: 2, shelterGapAttempts: 0 }, { name: 'skeleton', d: 6.8, recentDamageMs: 500 })
const a3 = death250ShelterGapDecision({ hp: 5.5, enclosed: true, coverValue: 0.813, openCells: 2, shelterGapAttempts: 3 }, { name: 'skeleton', d: 6.8, recentDamageMs: 500 })
assert.ok(a3.exposure > a0.exposure, 'attempt evidence compounds ' + a0.exposure + ' -> ' + a3.exposure)
// Melee / far ranged collapse.
assert.strictEqual(death250ShelterGapDecision({ hp: 5, enclosed: true, coverValue: 0.8 }, { name: 'zombie', d: 5, recentDamageMs: 100 }).exposure, 0, 'melee not ranged gap')
const far = death250ShelterGapDecision({ hp: 20, enclosed: true, coverValue: 0.813, openCells: 2 }, { name: 'skeleton', d: 24, recentDamageMs: null })
assert.ok(far.exposure < 0.05, 'far skeleton collapses ' + JSON.stringify(far))
console.log('test-death250-shelter-gap PASS', JSON.stringify({ action: replay.action, utilities: replay.utilities, gap250: replay.gap250 }))
