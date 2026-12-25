// DEATH253B_ENGAGE_CARRY_ROUTE_V1 (death #253, 2026-12-25 13:21
// Taipei): approachFight 0.903 > watch 0.877 vs zombie@16.1 dy+7,
// hp20/food19, stone sword, NO armor/shield, pack worth ~50
// (raw_iron x4, stone tools, white_wool x3, cooked food, cobble).
// combatDecision deathCost priced only hp/food (2.0 at full vitals),
// never the carried pack death would drop; approach cost priced dy
// linearly while the real route dug stone ~24s (surround 0.08->0.68,
// win 0.77->0.63, dusk closing); the 1400ms approach segment's goto
// fell into dig-path traversal (90s deadline) and swallowed the
// DEATH123 re-price segment; contact gap-seal kept retrying failed
// placements under fresh hits hp17.5->6. Fixes price continuously:
// carriedValue log-term in deathCost, approach route-seconds cost,
// caller segment budget honoured by goto (engineering contract),
// gap-seal abort on placement-failure evidence + fresh contact
// damage so seal-outcome pricing owns the body sooner.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH253B_ENGAGE_CARRY_ROUTE_V1'), 'marker present')
assert.ok(src.includes('carriedValue: (() => { try { return deathCost().score'), 'snapshot carries pack value')
assert.ok(src.includes('segment budget'), 'goto honours caller segment budget')
assert.ok(src.includes('seal geometry failing under fresh contact damage'), 'gap-seal abort wiring')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return m[0]
}
// Stub the pricing neighbours at episode-calibrated values; keep the
// real DEATH253 darkness decision in the loop.
const stubs = `
const combatWinChance = (s, h) => s._wc
const surroundScore = hs => ({ score: hs[0]._surround ?? 0.08, angular: 0 })
const threatScoreDecision = (s, h) => ({ score: s._threat ?? 0.001, ranged: false })
const hostileObservationInfo = h => ({ stillFactor: 1, stillEvidence: 0 })
const death238RangedApproachDecision = () => ({ cost: 0, reason: 'not-ranged' })
const watchClosingDecision = () => ({ score: 0.001, eta: null })
const death240SealExposureDecision = () => ({ cost: 0 })
const death242SealVsFleeDecision = () => ({ digInBonus: 0, fleePenalty: 0, sealDeficit: 0, reason: '' })
const death244WitchMagicDecision = () => ({ watchPenalty: 0, fleeBonus: 0, digInBonus: 0, fightPenalty: 0, reason: '' })
const death248SwitchCommitDecision = () => ({ fleePenalty: 0, digInBonus: 0, reason: '' })
const death249ContactSeparationDecision = () => ({ fleePenalty: 0, barrierBonus: 0, pillarBonus: 0, reason: '' })
const death250ShelterGapDecision = () => ({ watchPenalty: 0, digInBonus: 0, barrierBonus: 0, reason: '' })
const death251DigExposureDecision = () => ({ watchPenalty: 0, barrierBonus: 0, digInBonus: 0, fleeBonus: 0, reason: '' })
const audit1255StallExitDecision = () => ({ exitBonus: 0, relocatePenalty: 0, watchPenalty: 0, commit: false, reason: '' })
const endermanNeutralDecision = () => ({ factor: 1, neutralEvidence: 0 })
const spiderNeutralDecision = () => ({ factor: 1, neutralEvidence: 0 })
`
const combatDecisionFn = eval(stubs + extract('death253DarkStationaryDecision') + '\n' + extract('combatDecision') + '\ncombatDecision')

const episode = {
  hp: 20, food: 19, armor: 0, shield: false, weaponName: 'stone_sword', cooked: 1,
  tod: 9311, internalLight: 11, secondsToSpawn: 193, carriedValue: 50, scaffold: 189,
  _wc: { chance: 0.77, ttk: 5.1, ttd: 8.9 }, _threat: 0.001,
  hostiles: [
    { name: 'zombie', d: 16.1, dy: 7, los: true, closingSpeed: 0, stillSecs: 0, _surround: 0.08 },
    { name: 'creeper', d: 26.9, dy: 0, los: true, closingSpeed: 0, stillSecs: 0 }
  ]
}
const replay = combatDecisionFn(episode)
assert.notStrictEqual(replay.action, 'approachFight', 'episode no longer engages uphill ' + JSON.stringify(replay.utilities))
assert.ok(replay.utilities.watch > replay.utilities.approachFight, 'watch beats approach ' + JSON.stringify(replay.utilities))
assert.ok(replay.engage253b.routeCost > 0.2, 'route seconds priced ' + JSON.stringify(replay.engage253b))
// Carried pack is the difference: same geometry, empty pack engages
// far more readily (continuous, not a ban).
const empty = combatDecisionFn({ ...episode, carriedValue: 0 })
assert.ok(empty.utilities.approachFight > replay.utilities.approachFight + 0.5,
  'carried value moves approach utility ' + empty.utilities.approachFight + ' vs ' + replay.utilities.approachFight)
// Counterexample: genuinely favourable fight still engages -- fed,
// armoured, shield, flat short approach, daylight, light pack.
const geared = combatDecisionFn({
  hp: 20, food: 20, armor: 4, shield: true, weaponName: 'iron_sword', cooked: 2,
  tod: 6000, internalLight: 15, secondsToSpawn: 9999, carriedValue: 10, scaffold: 64,
  _wc: { chance: 0.95, ttk: 2.5, ttd: 30 }, _threat: 0.3,
  hostiles: [{ name: 'zombie', d: 7, dy: 0, los: true, closingSpeed: 1, stillSecs: 0, _surround: 0 }]
})
assert.strictEqual(geared.action, 'approachFight', 'geared flat daylight fight still engages ' + JSON.stringify(geared.utilities))
// Low-hp night creeper protection not weakened.
const creeper = combatDecisionFn({
  hp: 8, food: 5, armor: 0, shield: false, weaponName: 'stone_sword', cooked: 0,
  tod: 14000, nightExposed: true, internalLight: 0, spawnableHere: true, secondsToSpawn: 0,
  carriedValue: 30, scaffold: 64,
  _wc: { chance: 0.4, ttk: 5.1, ttd: 3 }, _threat: 0.5,
  hostiles: [{ name: 'creeper', d: 9, dy: 0, los: true, closingSpeed: 2, stillSecs: 0, _surround: 0.2 }]
})
assert.notStrictEqual(creeper.action, 'approachFight', 'low-hp night creeper not engaged ' + JSON.stringify(creeper.utilities))
console.log('test-death253b-engage-carry-route PASS', JSON.stringify({
  replay: replay.action, utilities: replay.utilities, engage253b: replay.engage253b,
  emptyApproach: empty.utilities.approachFight, geared: geared.action, creeper: creeper.action
}))
