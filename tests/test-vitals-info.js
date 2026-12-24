// VITALS_INFO_V1: hunger was already in info-memory self + live decisions;
// hidden saturation now cached and scored continuously.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
globalThis.HUNGER_MECHANICS = require('./harness/extract').globalDecl('HUNGER_MECHANICS') // test harness: bot.js helper the extracted code calls
globalThis.hungerMechanicsDecision = require('./harness/extract').globalDecl('hungerMechanicsDecision') // test harness: bot.js helper the extracted code calls
assert(src.includes('VITALS_INFO_V1'))
// info cache wiring: self saturation/exhaustion, signature refresh, planner brief, action facts
assert(/self = \{[^}]*saturation: bot\.foodSaturation/.test(src), 'info-memory self carries saturation')
assert(src.includes('Math.round((bot.foodSaturation || 0) * 2) / 2'), 'signature refreshes on saturation change')
assert(src.includes('Vitals (live, also info-memory self'), 'planner brief vitals line')
assert(src.includes('effectiveSatiety: r.vitals.effectiveSatiety'), 'food action-effect facts carry vitals')
const a = src.indexOf('function vitalsDecision'); const b = src.indexOf('function foodReserve', a)
assert(a > 0 && b > a); eval(src.slice(a, b))
const full = vitalsDecision({ hp: 20, food: 18, saturation: 18 })
const empty = vitalsDecision({ hp: 20, food: 18, saturation: 0 })
assert(full.effectiveSatiety === 36 && empty.effectiveSatiety === 18)
assert(empty.urgency > full.urgency, 'same hunger bar, empty saturation = more urgent')
assert(empty.topUpValue >= 1.2 && full.topUpValue === 0, 'top-up only when buffer empty')
assert(vitalsDecision({ hp: 20, food: 20, saturation: 5 }).regen === 'fast')
assert(vitalsDecision({ hp: 20, food: 20, saturation: 0 }).regen === 'slow')
assert(vitalsDecision({ hp: 10, food: 0, saturation: 0 }).regen === 'starving')
assert(vitalsDecision({ hp: 20, food: 6, saturation: 6 }).canSprint === false)
assert(vitalsDecision({ hp: 20, food: 10, saturation: 99 }).saturation === 10, 'saturation capped at hunger')
// eat scoring uses capped saturation gain + buffer
const c = src.indexOf('const FOOD_VALUE'); const d = src.indexOf('function cookOpportunity', c)
eval(src.slice(c, d))
const topUp = eatDecisionFor('cooked_beef', { food: 20, hp: 20, saturation: 0, cookOpp: 0 })
assert(topUp.gain === 0 && topUp.satGain === 12.8 && topUp.score > 0, 'full hunger, empty saturation: cooked beef still worth eating')
const capped = eatDecisionFor('cooked_beef', { food: 10, hp: 20, saturation: 10, cookOpp: 0 })
assert(capped.satGain === 8, 'satGain capped at post-eat hunger 18, got ' + capped.satGain)
assert(eatDecisionFor('beef', { food: 18, hp: 20, saturation: 0, cookOpp: 0.9 }).score < 0, 'raw still reserved for cooking')
console.log('test-vitals-info PASS urgencyEmpty=' + empty.urgency + ' urgencyFull=' + full.urgency + ' topUp=' + topUp.score)
