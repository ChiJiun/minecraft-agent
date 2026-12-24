// AUDIT1655_COMBAT_APPROACH_INFO_V1 (2026-12-16 audit 16:55 Taipei):
// after MIGRATION_V1 tunnelled east and surfaced, approachFight priced a
// skeleton 15.5 blocks away underground (dy=-6, no LOS, no shield,
// food 12, threat 0.1) above watch, so the bot dug a 10-step path back
// west for ~55s, reached 2.2 blocks, then flipped to barrierFlee.
// Approach cost must carry no-LOS / vertical / enclosed terrain facts.
const fs = require('fs')
globalThis.MOB_STATS = require('./harness/extract').globalDecl('MOB_STATS') // test harness: bot.js helper the extracted code calls
globalThis.death238RangedApproachDecision = require('./harness/extract').globalDecl('death238RangedApproachDecision') // test harness: bot.js helper the extracted code calls
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1655_COMBAT_APPROACH_INFO_V1'), 'marker present')

function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const surroundScore = extract('surroundScore')
const MOB_STATS = { zombie: { hp: 20, dmg: 3, interval: 1 }, skeleton: { hp: 20, dmg: 3, interval: 1.6 } }
const combatWinChance = extract('combatWinChance')
const hostileObservationInfo = extract('hostileObservationInfo') // AUDIT1725 dependency
const threatScoreDecision = extract('threatScoreDecision')
const combatDecision = extract('combatDecision')

const base = { hp: 20, food: 12, armor: 0, shield: false, weapon: true, weaponName: 'stone_sword', weaponDps: 5, cooked: 0, nightExposed: false }
// Audit replay: distant underground skeleton, no LOS, dy=-6 -> do not dig to it.
const replay = combatDecision({ ...base, hostiles: [{ name: 'skeleton', d: 15.5, dy: -6, dx: -12, dz: -8, los: false }] })
assert.notStrictEqual(replay.action, 'approachFight', 'no dig-to-skeleton ' + JSON.stringify(replay))
assert.ok(replay.utilities.approachFight < replay.utilities.watch, 'approach priced below watch ' + JSON.stringify(replay.utilities))
// Same skeleton in the open with LOS is cheaper to approach (terrain info, not a ban).
const open = combatDecision({ ...base, hostiles: [{ name: 'skeleton', d: 15.5, dy: 0, dx: -15.5, dz: 0, los: true }] })
assert.ok(open.utilities.approachFight > replay.utilities.approachFight, 'LOS/flat approach cheaper')
// Daylight isolated zombie on open ground can still be approached to learn.
const day = combatDecision({ hp: 20, food: 20, armor: 0, shield: false, weapon: true, weaponName: 'stone_sword', weaponDps: 5, cooked: 2, nightExposed: false, hostiles: [{ name: 'zombie', d: 14, dx: 14, dz: 0, los: true }] })
assert.strictEqual(day.action, 'approachFight', 'day isolated approach ' + JSON.stringify(day))
// Close fight unchanged.
const close = combatDecision({ ...base, food: 20, cooked: 2, armor: 4, shield: true, hostiles: [{ name: 'zombie', d: 2.5, dx: 2.5, dz: 0, los: true }] })
assert.strictEqual(close.action, 'fight', 'close fight ' + JSON.stringify(close))
console.log('test-audit1655-combat-approach-info PASS', replay.action, JSON.stringify(replay.utilities))
