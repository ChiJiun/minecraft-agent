// RAW_EAT_V1: raw food eaten by continuous utility (hunger/hp need, saturation,
// poison expectation, cooking opportunity), no binary emergency gate.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('RAW_EAT_V1'))
assert(!src.includes('emergencyEat'), 'binary emergency gate removed')
const a = src.indexOf('const FOOD_VALUE'); const b = src.indexOf('function cookOpportunity', a)
assert(a > 0 && b > a)
eval(src.slice(a, b))
// not hungry + can cook: reserve raw beef (negative utility)
assert(eatDecisionFor('beef', { food: 18, hp: 20, cookOpp: 0.9 }).score < 0, 'reserve beef when full+cookable')
// hungry + no fuel: eat raw beef
assert(eatDecisionFor('beef', { food: 12, hp: 14, cookOpp: 0.1 }).score > 0, 'eat beef hungry no fuel')
// raw chicken: moderate hunger, no cooking opportunity -> eat despite 30% poison
assert(eatDecisionFor('chicken', { food: 12, hp: 14, cookOpp: 0.1 }).score > 0, 'eat chicken moderate')
// raw chicken when nearly full + cookable -> reserve
assert(eatDecisionFor('chicken', { food: 17, hp: 18, cookOpp: 0.9 }).score < eatDecisionFor('beef', { food: 17, hp: 18, cookOpp: 0.9 }).score, 'chicken poison+cook cost')
// rotten flesh: only worth it when starving/low hp, not when comfortable
assert(eatDecisionFor('rotten_flesh', { food: 16, hp: 18, cookOpp: 0 }).score < 0, 'skip rotten comfortable')
assert(eatDecisionFor('rotten_flesh', { food: 4, hp: 8, cookOpp: 0 }).score > 0, 'eat rotten starving')
// cooked always beats raw same hunger
assert(eatDecisionFor('cooked_beef', { food: 10, hp: 12, cookOpp: 0.9 }).score > eatDecisionFor('beef', { food: 10, hp: 12, cookOpp: 0.9 }).score)
console.log('test-raw-eat PASS beefFull=' + eatDecisionFor('beef', { food: 18, hp: 20, cookOpp: 0.9 }).score +
  ' beefHungry=' + eatDecisionFor('beef', { food: 12, hp: 14, cookOpp: 0.1 }).score +
  ' chicken=' + eatDecisionFor('chicken', { food: 12, hp: 14, cookOpp: 0.1 }).score +
  ' rottenStarving=' + eatDecisionFor('rotten_flesh', { food: 4, hp: 8, cookOpp: 0 }).score)
