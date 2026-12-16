// WATER_PREEMPT_V1: drowned 2026-12-15 ~23:57 Taipei. escapeWater intent
// (priority 98) queued, but gatherWood->explore->goto->digPath swallowed
// every interrupt as a plain goto failure and retried new directions for
// ~25s until oxygen hit 0. Interrupts must propagate and unwind the skill.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

assert.ok(src.includes('function waterEmergency'), 'waterEmergency helper exists')
assert.ok(src.includes('function throwIfWaterEmergency'), 'throwIfWaterEmergency helper exists')
assert.ok(/gotoOnce[\s\S]{0,200}throwIfWaterEmergency\('goto:'/.test(src), 'gotoOnce aborts in water emergency')
assert.ok(src.includes("if (/WATER_REFLEX_INTERRUPT/.test(e.message)) throw e"), 'goto catch rethrows water interrupt, never retries')
assert.ok(src.includes("throwIfWaterEmergency('explore')"), 'explore aborts in water emergency')
assert.ok(src.includes("throwIfWaterEmergency('explore-segment')"), 'explore segments abort in water emergency')
assert.ok(src.includes('__waterEscapeQueued'), 'escapeWater enqueued once per episode, not every 250ms')

// digPathDecision: in water / low oxygen must not start dig-path strategies.
const seg = src.slice(src.indexOf('function digPathDecision'), src.indexOf('function digBlockSafety'))
const { digPathDecision } = new Function(seg + ';return {digPathDecision}')()
const base = { hp: 20, oxygen: 20, inWater: false, hostileDist: 999, mustShelter: false, reflexBusy: false }
assert.strictEqual(digPathDecision(base).eligible, true, 'dry healthy dig-path eligible')
assert.strictEqual(digPathDecision({ ...base, inWater: true, oxygen: 4 }).eligible, false, 'in water low oxygen: no dig-path')
assert.strictEqual(digPathDecision({ ...base, oxygen: 10 }).eligible, false, 'low oxygen: no dig-path')

// DEATH110 (2026-12-16): escapeEnclosed ran via runSurvival (currentSkill
// empty) and stair-dug into a water pocket; the water reflex triggered at
// oxygen 20 but sleep/dig retries never yielded, underwater stone digs
// (digMs 14100) burned oxygen 20->0. Non-escape digging must abort and
// unwind; escapeWater's own digging stays exempt via waterEmergency().
assert.ok(src.includes('DEATH110'), 'death110 fix marker present')
assert.ok(src.includes("throwIfWaterEmergency('dig:' + block.name)"), 'dig attempts abort in water emergency')
assert.ok(src.includes("throwIfWaterEmergency('stairUp')"), 'stair escape aborts in water emergency')
assert.ok(/waterAbort[\s\S]{0,400}throw new Error\('WATER_REFLEX_INTERRUPT'\)/.test(src), 'mid-dig water abort unwinds, not retry')
assert.ok(src.includes('(currentSkill || globalThis.__execOwner) && globalThis.__waterReflex'), 'sleep yields for survival-owner work with empty currentSkill')
assert.ok(/function waterEmergency \(\) \{[\s\S]{0,300}globalThis\.__inWaterReflex \|\| currentSkill === 'escapeWater'/.test(src), 'escapeWater own digging exempt from water emergency')
assert.ok(src.includes('DEATH118_SHORE_SHELTER_ARBITRATION_V1'), 'death118 shallow shelter arbitration present')

console.log('test-water-preempt PASS')
