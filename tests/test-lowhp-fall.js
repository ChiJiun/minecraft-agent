// LOWHP_FALL_V1 (death #104): hp0.17 native searchForEntity -> goToGoal
// no path -> destructive default Movements -> lethal 3-block fall.
// Verifies hp-graded drop caps in bot.js + native skills.js, the
// no-path-at-low-hp refusal, and the movements watchdog.
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const root = path.join(__dirname, '..')
const bot = fs.readFileSync(path.join(root, 'src/bot/bot.js'), 'utf8')
const skills = fs.readFileSync(path.join(root, 'src/mindcraft/src/agent/library/skills.js'), 'utf8')

function extract (src, name) {
  const i = src.indexOf('function ' + name)
  assert(i >= 0, name + ' exists')
  let depth = 0; let j = src.indexOf('{', i)
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') depth++
    else if (src[k] === '}') { depth--; if (!depth) return src.slice(i, k + 1) }
  }
  throw new Error('unbalanced ' + name)
}
// bot.js pure functions
const botFns = ['fallDamageEstimate', 'safeMaxDropDown', 'applyFallRiskMovements', 'lowHpFallRisk'].map(n => extract(bot, n)).join('\n')
const api = new Function(botFns + '; return { fallDamageEstimate, safeMaxDropDown, applyFallRiskMovements, lowHpFallRisk }')()
assert.strictEqual(api.fallDamageEstimate(3), 0)
assert.strictEqual(api.fallDamageEstimate(3.2), 1, 'death #104 drop was lethal at hp0.17')
assert.strictEqual(api.lowHpFallRisk(0.17, 3.2).lethal, true)
assert.strictEqual(api.safeMaxDropDown(0.17), 1)
assert.strictEqual(api.safeMaxDropDown(3.9), 1)
assert.strictEqual(api.safeMaxDropDown(4), 2)
assert.strictEqual(api.safeMaxDropDown(8), 3)
assert.strictEqual(api.safeMaxDropDown(12), 4)
assert.strictEqual(api.safeMaxDropDown(20), 4)
assert.strictEqual(api.safeMaxDropDown(0.17, 5), 2, 'hostile close: fleeing tradeoff +1')
const mv = { maxDropDown: 4, allowParkour: true, allowSprinting: true, canDig: true }
api.applyFallRiskMovements(mv, 0.17, 999)
assert.deepStrictEqual(mv, { maxDropDown: 1, allowParkour: false, allowSprinting: false, canDig: true }) // watchdog leaves canDig for unstuck dig-to-surface
const mvFull = { maxDropDown: 2, allowParkour: false, allowSprinting: false, canDig: false }
api.applyFallRiskMovements(mvFull, 20, 999)
assert.strictEqual(mvFull.maxDropDown, 2, 'guard only lowers caps, never raises bot.js cap')
// watchdog re-grades native-installed movements
assert(bot.includes('__lowHpFallWatchdog'), 'watchdog present')
assert(bot.includes('[low-hp fall guard]'), 'watchdog log present')
assert(bot.includes('safeMaxDropDown(bot.health)'), 'manual walk uses hp-graded drop')
// skills.js native layer
assert(skills.includes('applyLowHpFallGuard(bot, nonDestructiveMovements)'), 'non-destructive graded before search')
assert(skills.includes('applyLowHpFallGuard(bot, destructiveMovements)'), 'destructive graded before search')
assert(skills.includes('not navigating destructively'), 'no-path low-hp refusal')
const skillsFn = extract(skills.replace('export function safeMaxDropDown', 'function safeMaxDropDown'), 'safeMaxDropDown')
const safe2 = new Function(skillsFn + '; return safeMaxDropDown')()
for (const hp of [0.17, 2, 4, 6, 8, 12, 20]) assert.strictEqual(safe2(hp), api.safeMaxDropDown(hp), 'bot/skills cap agree hp=' + hp)
console.log('test-lowhp-fall PASS')
