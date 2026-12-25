// DEATH253_DARK_STATIONARY_APPROACH_V1 (death #253, 2026-12-25
// 13:21 Taipei): local-dark pocket sky/block/internal 0/0/0,
// mineIron->smeltIron stationary ~60s, then approachFight 0.903 >
// watch 0.877 vs zombie@16.1 (no armor/shield, crowd near) dug a
// stair tunnel ~24s into contact and was killed.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH253_DARK_STATIONARY_APPROACH_V1'), 'marker present')
assert.ok(src.includes('dark253.approachPenalty'), 'approach wiring')
assert.ok(src.includes('_dark253.pressureAdd'), 'interrupt wiring')
assert.ok(src.includes('spawnableHere: r.spawnableHere'), 'darkness facts wired')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const death253DarkStationaryDecision = extract('death253DarkStationaryDecision')
const death249StationaryClosingDecision = extract('death249StationaryClosingDecision')
const death252DawnResidualDecision = extract('death252DawnResidualDecision')
const endermanNeutralDecision = extract('endermanNeutralDecision')
const spiderNeutralDecision = extract('spiderNeutralDecision')
const rangedNoFireEvidenceDecision = extract('rangedNoFireEvidenceDecision')
const death236UnstuckYieldDecision = extract('death236UnstuckYieldDecision')
const nonCombatInterruptDecision = extract('nonCombatInterruptDecision')

// Replay approach: zombie 16.1, dy7, no LOS (tunnel), crowd 4, dark.
const replay = death253DarkStationaryDecision(
  { hp: 20, food: 19, armor: 0, shield: false, weaponName: 'stone_sword', spawnableHere: true, localDark: true, internalLight: 0, secondsToSpawn: 200, taskName: 'approachFight', approachSecs: 29, hostileCount: 4, enclosed: false },
  { name: 'zombie', d: 16.1, dy: 7, los: false, closingSpeed: 0 })
assert.ok(replay.approachPenalty > 1.1, 'approach penalty flips 0.903 below watch/flee ' + JSON.stringify(replay))
assert.ok(replay.digInBonus > 0.4 && replay.watchPenalty > 0.3, 'seal gains, watch pays ' + JSON.stringify(replay))
// Replay stationary smelt in darkness, zombie closing 13.4/3.1.
const smelt = death253DarkStationaryDecision(
  { hp: 20, food: 20, armor: 0, shield: false, weapon: true, spawnableHere: true, localDark: true, internalLight: 0, secondsToSpawn: 208, taskName: 'smeltIron', stationarySecs: 30, hostileCount: 2 },
  { name: 'zombie', d: 13.4, los: true, closingSpeed: 3.1 })
assert.ok(smelt.pressureAdd > 0.35, 'stationary dark work pressure ' + JSON.stringify(smelt))
const interrupt = nonCombatInterruptDecision({ skill: 'smeltIron', botSpeed: 0, hostileName: 'zombie', hostileDist: 13.4, hostileCount: 2, closingSpeed: 3.1, hostileClosingSpeed: 3.1, recentDamageMs: null, hp: 20, food: 20, canSprint: true, weapon: true, shield: false, armorPoints: 0, enclosed: false, coverValue: 0, los: true, stillSecs: 0, tod: 9031, dy: 0, nightExposed: false, spawnableHere: true, localDark: true, internalLight: 0, secondsToSpawn: 208 })
assert.ok(interrupt.interrupt, 'smelt interrupted in darkness ' + JSON.stringify(interrupt))
// Collapses: lit daylight geared isolated approach; sealed dark work.
const lit = death253DarkStationaryDecision(
  { hp: 20, food: 20, armor: 4, shield: true, weaponName: 'iron_sword', spawnableHere: false, localDark: false, internalLight: 15, secondsToSpawn: 600, taskName: 'approachFight', approachSecs: 5, hostileCount: 1 },
  { name: 'zombie', d: 16.1, dy: 0, los: true, closingSpeed: 0 })
assert.ok(lit.approachPenalty < replay.approachPenalty * 0.15, 'lit geared isolated collapses ' + JSON.stringify(lit))
const sealed = death253DarkStationaryDecision(
  { hp: 20, food: 20, armor: 0, shield: false, weapon: true, spawnableHere: true, localDark: true, internalLight: 0, secondsToSpawn: 100, taskName: 'smeltIron', stationarySecs: 60, hostileCount: 3, enclosed: true },
  { name: 'zombie', d: 10, los: false, closingSpeed: 1 })
assert.ok(sealed.exposure < smelt.exposure * 0.25, 'sealed work collapses ' + JSON.stringify(sealed))
// Torch-lit (block light) stationary work prices far below dark.
const torched = death253DarkStationaryDecision(
  { hp: 20, food: 20, armor: 0, shield: false, weapon: true, spawnableHere: false, localDark: false, internalLight: 12, secondsToSpawn: 208, taskName: 'smeltIron', stationarySecs: 30, hostileCount: 2 },
  { name: 'zombie', d: 13.4, los: true, closingSpeed: 3.1 })
assert.ok(torched.pressureAdd < smelt.pressureAdd * 0.3, 'torch light collapses ' + JSON.stringify(torched))
console.log('test-death253-dark-stationary PASS', JSON.stringify({ replay, smelt, lit, sealed, interruptPressure: interrupt.pressure }))
