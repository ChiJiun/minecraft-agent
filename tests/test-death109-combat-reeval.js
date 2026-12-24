// DEATH109_COMBAT_REEVAL_V1: death #109 (2026-12-16) hp20->0 vs one zombie
// at night, stone sword + shield, no armor. combatDecision flipped
// fight->digIn by hp14, but combatLoop never re-asked it and fought to
// the hp<=4 exit, then fleeOrFight ate in place. Fix: periodic re-eval
// in the loop + post-fight retreat instead of eating in front of target.
const fs = require('fs')
const assert = require('assert')
const bot = fs.readFileSync(require('path').join(__dirname, '../src/bot/bot.js'), 'utf8')
globalThis.death238RangedApproachDecision = require('./harness/extract').globalDecl('death238RangedApproachDecision') // test harness: bot.js helper the extracted code calls
globalThis.hostileObservationInfo = require('./harness/extract').globalDecl('hostileObservationInfo') // test harness: bot.js helper the extracted code calls
function extract (name) {
  const m = bot.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const surroundScore = extract('surroundScore')
const MOB_STATS = { zombie: { hp: 20, dmg: 3, interval: 1 }, skeleton: { hp: 20, dmg: 3, interval: 1.6 }, creeper: { hp: 20, dmg: 20, interval: 1.5 } }
const liveStatusDecision = () => ({ combatDelta: 0, hpDrainPerSec: 0 })
const combatWinChance = extract('combatWinChance')
const threatScoreDecision = extract('threatScoreDecision')
const combatDecision = extract('combatDecision')
const snap = hp => ({ hp, food: 19, armor: 0, shield: true, weapon: true, weaponName: 'stone_sword', weaponDps: 5, cooked: 1, nightExposed: true, hostiles: [{ name: 'zombie', d: 1, dx: 1, dz: 0, los: true }, { name: 'skeleton', d: 22, dx: 10, dz: 19, los: true }] })
assert.strictEqual(combatDecision(snap(20)).action, 'fight', 'full hp may fight')
assert.ok(!['fight', 'approachFight'].includes(combatDecision(snap(14)).action), 'by hp14 decision must flip away from fight, got ' + combatDecision(snap(14)).action)
assert.ok(!['fight', 'approachFight'].includes(combatDecision(snap(5.6)).action), 'planner hp5.6 must not fight')
assert.ok(bot.includes('DEATH109_COMBAT_REEVAL_V1'), 'marker present')
assert.ok(bot.includes("log('[combat re-eval] DEATH109 decision flipped to'"), 'loop re-eval present')
assert.ok(bot.includes("log('[combat retreat] DEATH109 post-fight decision'"), 'post-fight retreat present')
console.log('test-death109-combat-reeval PASS', combatDecision(snap(20)).action, combatDecision(snap(14)).action, combatDecision(snap(5.6)).action)
