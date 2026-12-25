// DEATH252_DAWN_RESIDUAL_TASK_EXPOSURE_V1 (death #252, 2026-12-25
// 10:12 Taipei): hp10/food0 no armor/shield sealed for dawn; dawn
// clock released collectFood (escape climb ~20s), it policy-deferred,
// chestStore inherited the starvation benefit and climbed y71->80
// while a creeper closed 15.1 -> 8.7 (closing 2.5); interrupt only
// at 8.7, digIn cover-first at 3.9, blast at 1.0.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH252_DAWN_RESIDUAL_TASK_EXPOSURE_V1'), 'marker present')
assert.ok(src.includes('shelterExitDecisionNow(name)'), 'field defer passes task facts')
assert.ok(src.includes('shelterExitDecisionNow(label)'), 'surface escape passes task facts')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const death252DawnResidualDecision = extract('death252DawnResidualDecision')
const death249StationaryClosingDecision = extract('death249StationaryClosingDecision')
const endermanNeutralDecision = extract('endermanNeutralDecision')
const spiderNeutralDecision = extract('spiderNeutralDecision')
const rangedNoFireEvidenceDecision = extract('rangedNoFireEvidenceDecision')
const death236UnstuckYieldDecision = extract('death236UnstuckYieldDecision')
const nonCombatInterruptDecision = extract('nonCombatInterruptDecision')
const death237RangedExposureDecision = extract('death237RangedExposureDecision')
const hostileObservationInfo = extract('hostileObservationInfo')
const shelterExitDecision = extract('shelterExitDecision')

const dawn = 23300 // tod at release, ~1 min to dawn in the episode
// Replay: chestStore climb, creeper 15.1 closing, hp10/food0.
const chest = shelterExitDecision({ hp: 10, food: 0, cooked: 0, hostileName: 'creeper', hostileDist: 15.1, hostileCount: 1, enclosed: false, armor: 0, shield: false, weapon: true, los: true, stillSecs: 0, closingSpeed: 1.5, taskName: 'chestStore', exposureSecs: 27, tod: dawn, chestCooked: 0 })
assert.strictEqual(chest.action, 'hold', 'chestStore climb defers vs dawn creeper ' + JSON.stringify(chest))
// Same geometry, food work keeps more benefit but still holds when
// the creeper is this close with a long escape exposure.
const foodClose = shelterExitDecision({ hp: 10, food: 0, cooked: 0, hostileName: 'creeper', hostileDist: 15.1, hostileCount: 1, enclosed: true, armor: 0, shield: false, weapon: true, los: true, stillSecs: 0, closingSpeed: 1.5, taskName: 'collectFood', exposureSecs: 20, tod: dawn, chestCooked: 0 })
assert.strictEqual(foodClose.action, 'hold', 'collectFood exit holds vs close dawn creeper ' + JSON.stringify(foodClose))
assert.ok(foodClose.benefit > chest.benefit, 'food task benefit exceeds store climb ' + foodClose.benefit + ' > ' + chest.benefit)
// Farther creeper: starving food work still exits (AUDIT0455 kept).
const foodFar = shelterExitDecision({ hp: 10, food: 0, cooked: 0, hostileName: 'creeper', hostileDist: 24, hostileCount: 1, enclosed: true, armor: 0, shield: false, weapon: true, los: true, stillSecs: 0, closingSpeed: 0, taskName: 'collectFood', exposureSecs: 20, tod: dawn, chestCooked: 0 })
assert.strictEqual(foodFar.action, 'exit', 'far creeper releases starving food work ' + JSON.stringify(foodFar))
// Fed/geared daytime contrast: chestStore proceeds.
const geared = shelterExitDecision({ hp: 20, food: 18, cooked: 2, hostileName: 'creeper', hostileDist: 15.1, hostileCount: 1, enclosed: false, armor: 4, shield: true, weapon: true, los: true, stillSecs: 120, closingSpeed: 0, taskName: 'chestStore', exposureSecs: 27, tod: 6000, chestCooked: 4 })
assert.strictEqual(geared.action, 'exit', 'geared fed daytime chestStore exits ' + JSON.stringify(geared))
// Burning residual at dawn prices below non-burning creeper.
const zombieDawn = death252DawnResidualDecision({ hp: 10, food: 0, hostileName: 'zombie', hostileDist: 15.1, closingSpeed: 1.5, taskName: 'chestStore', exposureSecs: 27, tod: dawn, prospectiveExit: true })
const creeperDawn = death252DawnResidualDecision({ hp: 10, food: 0, hostileName: 'creeper', hostileDist: 15.1, closingSpeed: 1.5, taskName: 'chestStore', exposureSecs: 27, tod: dawn, prospectiveExit: true })
assert.ok(creeperDawn.riskAdd > zombieDawn.riskAdd * 2, 'non-burning residual outprices burning ' + creeperDawn.riskAdd + ' vs ' + zombieDawn.riskAdd)
// Interrupt: moving climb, separation failing, fires before 8.7.
const climb = nonCombatInterruptDecision({ skill: 'chestStore', botSpeed: 2.2, hostileName: 'creeper', hostileDist: 15.1, hostileCount: 1, closingSpeed: 1.5, hostileClosingSpeed: 1.5, recentDamageMs: null, hp: 10, food: 0, canSprint: false, weapon: true, shield: false, armorPoints: 0, enclosed: false, coverValue: 0, los: true, stillSecs: 0, tod: dawn, dy: 0, nightExposed: false })
assert.ok(climb.interrupt, 'climb interrupted at 15.1, not 8.7 ' + JSON.stringify(climb))
// Collapses: geared fed daytime stationary creeper far, enclosed.
const calm = nonCombatInterruptDecision({ skill: 'chestStore', botSpeed: 2.2, hostileName: 'creeper', hostileDist: 19, hostileCount: 1, closingSpeed: 0, hostileClosingSpeed: 0, recentDamageMs: null, hp: 20, food: 18, canSprint: true, weapon: true, shield: true, armorPoints: 20, enclosed: false, coverValue: 0, los: true, stillSecs: 300, tod: 6000, dy: 0, nightExposed: false })
assert.ok(!calm.interrupt, 'geared daytime far creeper does not interrupt ' + JSON.stringify(calm))
const sealed = death252DawnResidualDecision({ hp: 10, food: 0, hostileName: 'creeper', hostileDist: 8, closingSpeed: 0, taskName: 'craftChain', exposureSecs: 30, tod: dawn, enclosed: true, los: false })
assert.ok(sealed.riskAdd < creeperDawn.riskAdd * 0.3, 'sealed geometry collapses ' + JSON.stringify(sealed))
// Legacy callers without task/exposure facts keep prior pricing.
const legacy = shelterExitDecision({ hp: 20, food: 20, cooked: 0, hostileName: 'creeper', hostileDist: 19, hostileCount: 1, enclosed: false, armor: 0, shield: false })
assert.strictEqual(legacy.action, 'exit', 'audit1355 legacy replay unchanged ' + JSON.stringify(legacy))
console.log('test-death252-dawn-residual PASS', JSON.stringify({ chest: chest.action, foodClose: foodClose.action, foodFar: foodFar.action, geared: geared.action, climbPressure: climb.pressure, residual252: climb.residual252 }))
