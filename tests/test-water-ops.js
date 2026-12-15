// WATER_OPS_V2: enclosed submerged pocket drowning (2026-12-16 ~01:18 Taipei).
// Solid ceiling + head underwater: surfacing and unverified clear-column
// swims burned the whole oxygen budget; a parallel coder dig competed with
// escapeWater. Oxygen is priced as a time budget before any strategy starts.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

assert.ok(src.includes('WATER_OPS_V2'), 'WATER_OPS_V2 present')
assert.ok(src.includes('enclosed submerged pocket'), 'enclosed fast path in escapeWater')
assert.ok(src.includes('solid ceiling overhead, surfacing impossible'), 'swimSurface skips solid ceiling')
assert.ok(src.includes('verified open upward'), 'clear column verified to sky')
assert.ok(src.includes('coder dig blocked during water rescue'), 'coder dig blocked during water rescue')
assert.ok(src.includes('deferred in water'), 'coder queue deferred in water')

const seg = src.slice(src.indexOf('function oxygenBudgetMs'), src.indexOf('function ceilingSolidAbove'))
const { oxygenBudgetMs, waterOpsDecision } = new Function(seg + ';return {oxygenBudgetMs, waterOpsDecision}')()
assert.strictEqual(oxygenBudgetMs(20), 12750, 'full oxygen budget ~12.75s usable')
assert.strictEqual(oxygenBudgetMs(3), 0, 'reserve floor')
const enc = waterOpsDecision({ eyeWater: true, ceilingSolid: true, oxygen: 20, hasAirPocketItem: true, digMs: 3000 })
assert.strictEqual(enc.enclosed, true)
assert.strictEqual(enc.order[0], 'airPocket', 'door air pocket first in enclosed pocket')
assert.ok(!enc.order.includes('shoreSwim') && !enc.order.includes('surface') && !enc.order.includes('boat'), 'no impossible strategies enclosed')
const encSlow = waterOpsDecision({ eyeWater: true, ceilingSolid: true, oxygen: 8, hasAirPocketItem: false, digMs: 18750 })
assert.strictEqual(encSlow.digOk, false, 'slow dig exceeds oxygen budget')
assert.strictEqual(encSlow.order[encSlow.order.length - 1], 'digOverheadLastResort', 'slow dig only last resort')
const open = waterOpsDecision({ eyeWater: true, ceilingSolid: false, oxygen: 10, hasAirPocketItem: true })
assert.strictEqual(open.order[0], 'airPocket', 'low oxygen open water: air pocket before surface burn')
const calm = waterOpsDecision({ eyeWater: false, ceilingSolid: false, oxygen: 20 })
assert.strictEqual(calm.order[0], 'shoreSwim', 'head clear: sprint-swim to shore')
console.log('test-water-ops PASS')
