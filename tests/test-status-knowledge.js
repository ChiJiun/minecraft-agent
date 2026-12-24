// STATUS_KNOWLEDGE_V1: satiety/air-bubbles/status effects meaning + wiring
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
globalThis.HUNGER_MECHANICS = require('./harness/extract').globalDecl('HUNGER_MECHANICS') // test harness: bot.js helper the extracted code calls
globalThis.hungerMechanicsDecision = require('./harness/extract').globalDecl('hungerMechanicsDecision') // test harness: bot.js helper the extracted code calls
assert(src.includes('STATUS_KNOWLEDGE_V1'))
assert(src.includes('liveStatusDecision().effects'), 'info-memory self.effects interpreted, not bare ids')
assert(src.includes('statusBriefLine'), 'planner brief status line')
assert(src.includes("add('status-cure'") && src.includes("add('air-bubbles'") && src.includes("add('fire-escape'"), 'KB executable status checks')
assert(src.includes('[status cure] drinking milk'), 'milk cure wired into eat')
assert(src.includes('statusCombatDelta'), 'combat win-chance uses status deltas')
// extract pure section: STATUS table .. buildInfoMemory, plus vitalsDecision
const a = src.indexOf('const STATUS_EFFECT_INFO'); const b = src.indexOf('function buildInfoMemory', a)
assert(a > 0 && b > a)
const va = src.indexOf('function vitalsDecision'); const vb = src.indexOf('function foodReserve', va)
eval(src.slice(va, vb) + '\n' + src.slice(a, b).replace(/function liveStatusDecision[\s\S]*?(?=function statusBriefLine)/, '').replace(/function statusBriefLine[\s\S]*$/, ''))
// bubbles: 20 air = 10 bubbles ~15s; 6 air = 3 bubbles
let st = statusDecision({ hp: 20, food: 20, saturation: 10, oxygen: 20, inWater: true, eyeInWater: true, effects: {} })
assert(st.bubbles === 10 && st.airSeconds === 15 && st.drownUrgency === 0)
st = statusDecision({ hp: 20, food: 20, saturation: 10, oxygen: 6, inWater: true, eyeInWater: true, effects: {} })
assert(st.bubbles === 3 && st.drownUrgency === 10 && st.advice.some(x => x.includes('air bubbles 3/10')))
// water breathing negates drown urgency
st = statusDecision({ oxygen: 4, inWater: true, eyeInWater: true, effects: { 13: { amplifier: 0, duration: 1200 } } })
assert(st.canBreatheUnderwater && st.drownUrgency === 0 && st.beneficial.includes('water_breathing'))
// poison (id 19) cannot kill but urgent at low hp; wither (20) worse + cure value with milk
const poison = statusDecision({ hp: 3, effects: { 19: { amplifier: 0, duration: 600 } }, hasMilk: true })
assert(poison.harmful.includes('poison') && poison.effects[0].meaning.includes('cannot kill'))
assert(poison.advice.some(x => x.includes('stops at 1 hp')))
const wither = statusDecision({ hp: 20, effects: { 20: { amplifier: 0, duration: 600 } }, hasMilk: true })
assert(wither.urgency > statusDecision({ hp: 20, effects: { 19: { amplifier: 0, duration: 600 } }, hasMilk: true }).urgency)
assert(wither.cureValue >= 2.5, 'wither+milk cureValue triggers drink, got ' + wither.cureValue)
// weakness/mining fatigue hurt combat/mining; strength/resistance help; milk not worth losing only beneficial
const weak = statusDecision({ effects: [{ name: 'weakness', amplifier: 0, duration: 600 }, { name: 'mining_fatigue', amplifier: 0, duration: 600 }] })
assert(weak.combatDelta < 0 && weak.miningDelta < 0)
const buffed = statusDecision({ effects: [{ name: 'strength', amplifier: 0, duration: 1200 }, { name: 'resistance', amplifier: 0, duration: 1200 }], hasMilk: true })
assert(buffed.combatDelta > 0 && buffed.cureValue === 0 && buffed.opportunity > 0)
// hunger effect drains food; fire urgent unless fire resistance
assert(statusDecision({ effects: { 17: { amplifier: 0, duration: 600 } } }).foodDrain === 1)
assert(statusDecision({ onFire: true, effects: {} }).urgency >= 6)
assert(statusDecision({ onFire: true, effects: { 12: { amplifier: 0, duration: 1200 } } }).onFire === false)
// satiety still interpreted through vitals
st = statusDecision({ hp: 10, food: 18, saturation: 0, effects: {} })
assert(st.vitals.regen === 'slow' && st.vitals.canSprint === true)
assert(statusDecision({ hp: 10, food: 6, saturation: 0, effects: {} }).vitals.canSprint === false)
console.log('test-status-knowledge PASS witherCure=' + wither.cureValue + ' poisonUrgency=' + poison.urgency)
