// AUDIT1655_RAW_RESERVE_STARVE_V1 (2026-12-16 audit 16:55 Taipei):
// rawReserveDecision priced hp only, so at food 0 / hp 13 it kept
// reserving 3 raw porkchops for the furnace while starvation drained
// hp 13->10 during the cook wait. The wait must be priced against the
// cooked gain: starving -> eat one raw now, cook the rest.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1655_RAW_RESERVE_STARVE_V1'), 'marker present')
assert.ok(src.includes('food: bot.food, hostileClose:'), 'live wiring passes food level')

const FOOD_VALUE = { porkchop: [3, 1.8, 0], beef: [3, 1.8, 0], chicken: [2, 1.2, 0.3] }
const RAW_COOKED_GAIN = { beef: 8, porkchop: 8, chicken: 6 }
const m = src.match(/function rawReserveDecision \([\s\S]*?\n\}/)
assert.ok(m, 'rawReserveDecision extract')
const rawReserveDecision = eval('(' + m[0].replace('function rawReserveDecision', 'function') + ')')

// Audit replay: food 0, hp 13, furnace+fuel ready -> do not reserve.
assert.strictEqual(rawReserveDecision({ name: 'porkchop', cookOpp: 0.9, hp: 13, food: 0 }), false)
// Comfortable: reserve for cooking (cooked gain wins).
assert.strictEqual(rawReserveDecision({ name: 'porkchop', cookOpp: 0.9, hp: 20, food: 14 }), true)
assert.strictEqual(rawReserveDecision({ name: 'porkchop', cookOpp: 0.9, hp: 20, food: 6 }), true)
// Starving + hurt: eat raw now (food 0 = starvation damage while waiting).
assert.strictEqual(rawReserveDecision({ name: 'porkchop', cookOpp: 0.9, hp: 10, food: 0 }), false)
// No cooking opportunity / hostile close / very low hp: never reserve.
assert.strictEqual(rawReserveDecision({ name: 'porkchop', cookOpp: 0.25, hp: 20, food: 14 }), false)
assert.strictEqual(rawReserveDecision({ name: 'porkchop', cookOpp: 0.9, hp: 20, food: 14, hostileClose: true }), false)
assert.strictEqual(rawReserveDecision({ name: 'porkchop', cookOpp: 0.9, hp: 6, food: 14 }), false)
console.log('test-audit1655-raw-reserve-starve PASS')
