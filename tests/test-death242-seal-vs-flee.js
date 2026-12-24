// DEATH242_SEAL_VS_FLEE_V1 (death #242, 2026-12-24): hp2/food0, only
// flint, night phantom. fleeEat (0.600) beat digIn (0.566) on low-hp
// eating desire with zero cooked food; walk-flee cannot open
// separation from a diving phantom; digIn wins aborted via DEATH224
// contact pressure on the material dig, back to negative-gain flee,
// exposed 3.5,855 -> 54.9,865, killed. Seal vs flee now priced by
// expected damage: sprint mechanism vs mob chase speed, seal time by
// blocks/ground/pickaxe, hp/food/cooked vulnerability.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH242_SEAL_VS_FLEE_V1'), 'marker present')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const surroundScore = extract('surroundScore')
const MOB_STATS = { zombie: { hp: 20, dmg: 3, interval: 1 }, skeleton: { hp: 20, dmg: 3, interval: 1.6 }, creeper: { hp: 20, dmg: 20, interval: 1.5 }, enderman: { hp: 40, dmg: 7, interval: 1 }, spider: { hp: 16, dmg: 2, interval: 1 }, phantom: { hp: 20, dmg: 4, interval: 1.6 } }
const combatWinChance = extract('combatWinChance')
const hostileObservationInfo = extract('hostileObservationInfo')
const threatScoreDecision = extract('threatScoreDecision')
const watchClosingDecision = extract('watchClosingDecision')
const endermanNeutralDecision = extract('endermanNeutralDecision')
const spiderNeutralDecision = extract('spiderNeutralDecision')
const death238RangedApproachDecision = extract('death238RangedApproachDecision')
const death240SealExposureDecision = extract('death240SealExposureDecision')
const death242SealVsFleeDecision = extract('death242SealVsFleeDecision')
const combatDecision = extract('combatDecision')
const digInContactDecision = extract('digInContactDecision')

// Death242 replay: hp2/food0/cooked0, no seal blocks, stone ground,
// phantom closing at 7.2 then 5.6 -- digIn must win, fleeEat must not.
for (const d of [7.2, 5.6, 9.4]) {
  const dec = combatDecision({ hp: 2, food: 0, cooked: 0, armor: 0, shield: false, weapon: false, weaponName: null, weaponDps: 1, nightExposed: true, enclosed: false, scaffold: 0, sealBlocks: 0, groundName: 'stone', hasPickaxe: false, hostiles: [{ name: 'phantom', d, dy: 3, dx: d, dz: 0, los: true, closingSpeed: 2, stillSecs: 0 }] })
  assert.strictEqual(dec.action, 'digIn', 'death242 replay d=' + d + ' must digIn ' + JSON.stringify(dec.utilities))
  assert.ok(dec.sealVsFlee242.separationRate < 0, 'phantom separation negative')
}
// Soft ground / blocks in hand make sealing cheaper still.
const soft = death242SealVsFleeDecision({ hp: 2, food: 0, cooked: 0, nightExposed: true, sealBlocks: 0, groundName: 'dirt' }, { name: 'phantom', d: 7 })
const stone = death242SealVsFleeDecision({ hp: 2, food: 0, cooked: 0, nightExposed: true, sealBlocks: 0, groundName: 'stone', hasPickaxe: false }, { name: 'phantom', d: 7 })
assert.ok(soft.sealExpectedHp < stone.sealExpectedHp && soft.sealSecs < stone.sealSecs, 'soft ground seals cheaper ' + JSON.stringify(soft) + ' vs ' + JSON.stringify(stone))
// Fed sprinting bot vs zombie: separation positive, flee not crushed.
const fed = death242SealVsFleeDecision({ hp: 20, food: 20, cooked: 2, nightExposed: false, sealBlocks: 0, groundName: 'dirt' }, { name: 'zombie', d: 8 })
assert.ok(fed.separationRate > 0 && fed.fleePenalty < stone.fleePenalty, 'fed flee viable ' + JSON.stringify(fed))
const calm = combatDecision({ hp: 20, food: 20, cooked: 2, armor: 0, shield: false, weapon: true, weaponName: 'stone_sword', weaponDps: 5, nightExposed: false, enclosed: false, scaffold: 0, hostiles: [{ name: 'zombie', d: 14, dx: 14, dz: 0, los: true }] })
assert.notStrictEqual(calm.action, 'digIn', 'fed daytime zombie not digIn ' + JSON.stringify(calm.utilities))
// DEATH224 preserved: fed full-hp skeleton contact still aborts dig.
assert.strictEqual(digInContactDecision({ dist: 2.9, closingSpeed: 0.9, recentDamageMs: 9000, hp: 20, food: 20, mobName: 'skeleton', weapon: false, enclosed: false }).preempt, true, 'death224 skeleton abort preserved')
// Death242 material dig: starving phantom at 7.6/4.7 must not abort to
// negative-separation flee; true contact still preempts (dodge).
assert.strictEqual(digInContactDecision({ dist: 7.6, closingSpeed: 2, recentDamageMs: null, hp: 2, food: 0, mobName: 'phantom', weapon: false, enclosed: false }).preempt, false, 'phantom 7.6 material dig continues')
assert.strictEqual(digInContactDecision({ dist: 4.7, closingSpeed: 2, recentDamageMs: null, hp: 2, food: 0, mobName: 'phantom', weapon: false, enclosed: false }).preempt, false, 'phantom 4.7 material dig continues')
assert.strictEqual(digInContactDecision({ dist: 0.7, closingSpeed: 0, recentDamageMs: 1000, hp: 2, food: 0, mobName: 'phantom', weapon: false, enclosed: false }).preempt, true, 'true contact still dodges')
console.log('test-death242-seal-vs-flee PASS')
