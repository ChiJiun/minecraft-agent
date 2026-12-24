// AUDIT1725_COMBAT_STALE_THREAT_INFO_V1 (2026-12-16 audit 17:25 Taipei):
// dawn stray 22.6 blocks away, unmoving behind cover, hp10/food14: flat
// ranged barrierFlee bonus + low-hp field defer burned the whole daylight
// at one coordinate (sprint escape moved 0.0 every ~10s). Observed
// stillness / closing / LOS / fresh damage / zero-progress repeats now
// price exposure continuously; closing or shooting hostiles keep weight.
const fs = require('fs')
globalThis.death237RangedExposureDecision = require('./harness/extract').globalDecl('death237RangedExposureDecision') // test harness: bot.js helper the extracted code calls
globalThis.MOB_STATS = require('./harness/extract').globalDecl('MOB_STATS') // test harness: bot.js helper the extracted code calls
globalThis.death238RangedApproachDecision = require('./harness/extract').globalDecl('death238RangedApproachDecision') // test harness: bot.js helper the extracted code calls
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1725_COMBAT_STALE_THREAT_INFO_V1'), 'marker present')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const surroundScore = extract('surroundScore')
const MOB_STATS = { zombie: { hp: 20, dmg: 3, interval: 1 }, skeleton: { hp: 20, dmg: 3, interval: 1.6 }, stray: { hp: 20, dmg: 3, interval: 1.6 }, creeper: { hp: 20, dmg: 20, interval: 1.5 } }
const combatWinChance = extract('combatWinChance')
const hostileObservationInfo = extract('hostileObservationInfo')
const threatScoreDecision = extract('threatScoreDecision')
const combatDecision = extract('combatDecision')
const shelterExitDecision = extract('shelterExitDecision')

const base = { hp: 10, food: 14, armor: 0, shield: false, weapon: true, weaponName: 'stone_sword', weaponDps: 5, cooked: 0, nightExposed: false, enclosed: false }
// Audit replay: stray 22.6, dy=3, long observed still -> watch, not barrier loop.
const replay = combatDecision({ ...base, hostiles: [{ name: 'stray', d: 22.6, dy: 3, dx: -19, dz: 12, los: true, closingSpeed: 0, stillSecs: 540 }] })
assert.strictEqual(replay.action, 'watch', 'stale distant stray watch ' + JSON.stringify(replay.utilities))
// Even freshly seen, beyond arrow reach the cover bonus has decayed below watch.
const fresh = combatDecision({ ...base, hostiles: [{ name: 'stray', d: 22.6, dy: 3, dx: -19, dz: 12, los: true, closingSpeed: 0, stillSecs: 0 }] })
assert.ok(fresh.utilities.barrierFlee < fresh.utilities.watch, 'beyond-reach barrier decayed ' + JSON.stringify(fresh.utilities))
// Close ranged hostile still gets cover first.
const close = combatDecision({ ...base, hostiles: [{ name: 'stray', d: 8, dy: 0, dx: 8, dz: 0, los: true, closingSpeed: 1, stillSecs: 0 }] })
assert.strictEqual(close.action, 'barrierFlee', 'close stray barrier ' + JSON.stringify(close.utilities))
// Closing hostile at 14 keeps barrier above watch (stillness is evidence, not a ban).
const closing = combatDecision({ ...base, hostiles: [{ name: 'stray', d: 14, dy: 0, dx: 14, dz: 0, los: true, closingSpeed: 3, stillSecs: 0 }] })
assert.ok(closing.utilities.barrierFlee > closing.utilities.watch, 'closing stray barrier ' + JSON.stringify(closing.utilities))
// Zero-progress repeats price the same flee down.
const repeat = combatDecision({ ...base, fleeNoProgress: 5, hostiles: [{ name: 'stray', d: 14, dy: 0, dx: 14, dz: 0, los: true, closingSpeed: 0, stillSecs: 0 }] })
const once = combatDecision({ ...base, hostiles: [{ name: 'stray', d: 14, dy: 0, dx: 14, dz: 0, los: true, closingSpeed: 0, stillSecs: 0 }] })
assert.ok(repeat.utilities.barrierFlee < once.utilities.barrierFlee - 0.4, 'no-progress cost ' + JSON.stringify([once.utilities, repeat.utilities]))
// Fresh damage restores stillness weight.
assert.ok(hostileObservationInfo({ stillSecs: 540, recentDamageMs: 1000 }).stillFactor > 0.85, 'fresh damage restores')
assert.ok(hostileObservationInfo({ stillSecs: 540 }).stillFactor < 0.4, 'long still decays')
// Shelter-exit replay: same stray held field tasks all day; stillness releases.
const holdFresh = shelterExitDecision({ hp: 10, food: 14, cooked: 0, hostileName: 'stray', hostileDist: 22.6, hostileCount: 3, enclosed: false, stillSecs: 0, los: true, closingSpeed: 0 })
const exitStale = shelterExitDecision({ hp: 10, food: 14, cooked: 0, hostileName: 'stray', hostileDist: 22.6, hostileCount: 3, enclosed: false, stillSecs: 540, los: true, closingSpeed: 0 })
assert.ok(exitStale.risk < holdFresh.risk * 0.5, 'stale risk decays ' + JSON.stringify([holdFresh, exitStale]))
assert.strictEqual(exitStale.action, 'exit', 'stale stray releases field work ' + JSON.stringify(exitStale))
// Death107/108 replays still hold: lethal hp, hostile closing in.
const d107 = shelterExitDecision({ hp: 1.08, food: 0, cooked: 0, hostileName: 'zombie', hostileDist: 12.6, hostileCount: 1, enclosed: true, stillSecs: 0, los: true, closingSpeed: 2 })
assert.strictEqual(d107.action, 'hold', 'death107 hold ' + JSON.stringify(d107))
const d108 = shelterExitDecision({ hp: 0.97, food: 0, cooked: 0, hostileName: 'skeleton', hostileDist: 15, hostileCount: 1, enclosed: true, stillSecs: 0, los: true, closingSpeed: 1 })
assert.strictEqual(d108.action, 'hold', 'death108 hold ' + JSON.stringify(d108))
console.log('test-audit1725-combat-stale-threat PASS', replay.action, JSON.stringify(replay.utilities), 'shelter', holdFresh.risk, '->', exitStale.risk)
