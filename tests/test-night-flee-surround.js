// NIGHT_FLEE_SURROUND_V1: 夜間遊蕩/死路圍攻修復單測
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
const MOB_STATS = { zombie: { hp: 20, dmg: 3, interval: 1 }, skeleton: { hp: 20, dmg: 3, interval: 1.6 }, creeper: { hp: 20, dmg: 20, interval: 1.5 }, enderman: { hp: 40, dmg: 7, interval: 1 } }
const combatWinChance = eval('(' + bot.match(/function combatWinChance \(s, h\) \{[\s\S]*?\n\}/)[0].replace('function combatWinChance', 'function') + ')')
const threatScoreDecision = extract('threatScoreDecision')
const combatDecision = extract('combatDecision')
const nightTradeoffDecision = extract('nightTradeoffDecision')

// 圍攻:同方向兩怪 < 四面兩怪
const sameDir = surroundScore([{ d: 5, dx: 5, dz: 0 }, { d: 6, dx: 6, dz: 0 }])
const surrounded = surroundScore([{ d: 5, dx: 5, dz: 0 }, { d: 5, dx: -5, dz: 0 }, { d: 6, dx: 0, dz: 6 }, { d: 6, dx: 0, dz: -6 }])
assert.ok(surrounded.score > sameDir.score * 1.8, `surround ${surrounded.score} vs same ${sameDir.score}`)
assert.ok(surrounded.score >= 1.15, 'surrounded score high')

// 四面圍攻不迎戰
const enc = combatDecision({ hp: 20, food: 20, armor: 0, shield: false, weapon: true, weaponName: 'stone_sword', weaponDps: 5, cooked: 0, nightExposed: true, hostiles: [{ name: 'zombie', d: 5, dx: 5, dz: 0 }, { name: 'zombie', d: 5, dx: -5, dz: 0 }, { name: 'zombie', d: 6, dx: 0, dz: 6 }, { name: 'zombie', d: 6, dx: 0, dz: -6 }] })
assert.ok(['flee', 'digIn'].includes(enc.action), 'encircled flee/digIn got ' + enc.action)

// 白天孤立單隻仍主動試打(設計保留)
const day = combatDecision({ hp: 20, food: 20, armor: 0, shield: false, weapon: true, weaponName: 'stone_sword', weaponDps: 5, cooked: 2, nightExposed: false, hostiles: [{ name: 'zombie', d: 14, dx: 14, dz: 0 }] })
assert.strictEqual(day.action, 'approachFight', 'day isolated approach ' + JSON.stringify(day))

// 夜間地表+附近還有怪:不為試打走進怪群
const night = combatDecision({ hp: 20, food: 20, armor: 0, shield: false, weapon: true, weaponName: 'stone_sword', weaponDps: 5, cooked: 0, nightExposed: true, hostiles: [{ name: 'zombie', d: 14, dx: 14, dz: 0 }, { name: 'skeleton', d: 18, dx: -10, dz: 12 }] })
assert.strictEqual(night.action, 'watch', 'night approach watch ' + JSON.stringify(night))

// 夜間權衡:空背包滿血、刷怪夜、敵14格2隻、機會高 -> 不再整夜遊蕩(舊版 continue 15.6 vs shelter -9.6)
const nt = nightTradeoffDecision({ hp: 20, food: 20, cooked: 0, armor: 0, shield: false, weaponDps: 1, torches: 0, blocks: 0, hostileDist: 14, hostileCount: 2, dangerousCount: 0, surfaceSpawn: true, minsToDawn: 5.8, enclosed: false, opportunityScore: 11.8, missingPick: true, missingStonePick: true, missingSword: true, missingFurnace: true, ironDone: false, baseDone: false, chestKnown: false, deathCostScore: 0, respawnDist: 96, chestDist: 999 })
assert.notStrictEqual(nt.choice, 'continue', 'night empty hostile shelter ' + JSON.stringify(nt.utilities))
assert.ok(nt.deathProbability.shelter < nt.deathProbability.continue * 0.6, 'shelter risk much lower ' + JSON.stringify(nt.deathProbability))

// 無怪安全夜+高機會仍可續推進(不是硬門檻封洞)
const safe = nightTradeoffDecision({ hp: 20, food: 20, cooked: 4, armor: 2, shield: true, weaponDps: 5, torches: 16, blocks: 32, hostileDist: 999, hostileCount: 0, surfaceSpawn: true, minsToDawn: 5, enclosed: false, opportunityScore: 10, missingPick: false, missingStonePick: false, missingSword: false, missingFurnace: false, ironDone: false, baseDone: false, chestKnown: true, deathCostScore: 20, respawnDist: 32, chestDist: 16 })
assert.strictEqual(safe.choice, 'continue', 'safe equipped continue ' + JSON.stringify(safe.utilities))

// ARCH_AUDIT_BATCH1 audit replay: high pDeath continue must not beat shelter,
// and armor points (not piece count) must price vulnerability.
const auditNight = nightTradeoffDecision({ hp: 14, food: 12, cooked: 0, armor: 1, armorPoints: 2, shield: false, weaponDps: 3, torches: 2, blocks: 8, hostileDist: 8, hostileCount: 3, dangerousCount: 1, surfaceSpawn: true, minsToDawn: 6, enclosed: false, opportunityScore: 12, missingPick: false, missingStonePick: false, missingSword: false, missingFurnace: false, ironDone: false, baseDone: false, chestKnown: true, deathCostScore: 8, respawnDist: 64, chestDist: 32, foodAcquireScore: 6 })
assert.notStrictEqual(auditNight.choice, 'continue', 'audit high-pDeath not continue ' + JSON.stringify(auditNight))
assert.ok(auditNight.continueRiskMargin > 2, 'continue margin priced by pDeath')
const ironFull = nightTradeoffDecision({ hp: 20, food: 20, cooked: 4, armor: 4, armorPoints: 15, shield: false, weaponDps: 1, torches: 0, blocks: 0, hostileDist: 20, hostileCount: 1, surfaceSpawn: true, minsToDawn: 5, enclosed: false, opportunityScore: 8, ironDone: true, baseDone: true, chestKnown: true, deathCostScore: 20 })
const leatherFull = nightTradeoffDecision({ hp: 20, food: 20, cooked: 4, armor: 4, armorPoints: 7, shield: false, weaponDps: 1, torches: 0, blocks: 0, hostileDist: 20, hostileCount: 1, surfaceSpawn: true, minsToDawn: 5, enclosed: false, opportunityScore: 8, ironDone: true, baseDone: true, chestKnown: true, deathCostScore: 20 })
assert.ok(ironFull.deathProbability.continue < leatherFull.deathProbability.continue, 'armor points price risk')
console.log('test-night-flee-surround PASS', { sameDir, surrounded, day: day.action, night: night.action, nt: nt.choice, ntUtil: nt.utilities, safe: safe.choice })
// FOOD_NIGHT_CALIB_V2 death cost diminishing bulk
const deathCostDecision = extract('deathCostDecision')
const bulk = deathCostDecision([{ name: 'cobblestone', count: 255 }, { name: 'raw_copper', count: 188 }], 0)
assert.ok(bulk.score < 15, 'bulk cheap death cost not inflated ' + bulk.score)
const valuables = deathCostDecision([{ name: 'diamond', count: 1 }, { name: 'iron_chestplate', count: 1 }], 0)
assert.ok(valuables.score > bulk.score, 'valuables outweigh bulk ' + valuables.score + ' vs ' + bulk.score)
console.log('FOOD_NIGHT_CALIB_V2 night PASS bulk=' + bulk.score + ' valuables=' + valuables.score)
