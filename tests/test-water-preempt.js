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
console.log('test-water-preempt PASS')
