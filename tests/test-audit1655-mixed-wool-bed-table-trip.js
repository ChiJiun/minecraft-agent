// AUDIT1655_MIXED_WOOL_BED_TABLE_TRIP_V1: live replay 2026-12-27
// 08:34-09:15Z -- shield owned, iron_ingot=1, brown/gray/white wool x1
// each. Tool-craft decision was gather:iron_chestplate (needs 8 iron)
// with only fence deferring, but total wool=3 made _bedFeasible fire a
// crafting-table trip (alcove dig in the sealed shelter); mixed colors
// match no bed recipe (3 wool of ONE color + 3 planks, mechanism),
// __toolCraftDeferred was never set, and craftIronGear recorded a true
// failure into circuit cooldown x8. Bed feasibility is same-color stock;
// a gather/defer verdict with no iron-gear gain is a policy deferral for
// craftIronGear even when the table trip ran for bed/spare crafts.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
assert.ok(src.includes('AUDIT1655_MIXED_WOOL_BED_TABLE_TRIP_V1'), 'marker')
const seg = src.slice(src.indexOf('function audit1655BedCraftDecision'), src.indexOf('async function ensureBasicsForIronGear'))
const { audit1655BedCraftDecision } = new Function(seg + ';return {audit1655BedCraftDecision}')()
// Live incident: mixed wool total 3, planks 4 -> not feasible.
let d = audit1655BedCraftDecision({ woolByColor: { brown_wool: 1, gray_wool: 1, white_wool: 1 }, planks: 4, hasBed: false })
assert.strictEqual(d.feasible, false); assert.strictEqual(d.totalWool, 3); assert.strictEqual(d.sameColorMax, 1)
// Counterexamples: same-color 3 crafts; extra mixed wool on top still crafts.
assert.strictEqual(audit1655BedCraftDecision({ woolByColor: { white_wool: 3 }, planks: 3 }).feasible, true)
assert.strictEqual(audit1655BedCraftDecision({ woolByColor: { white_wool: 3, brown_wool: 2 }, planks: 6 }).feasible, true)
// Planks short / bed carried / no wool -> not feasible.
assert.strictEqual(audit1655BedCraftDecision({ woolByColor: { white_wool: 3 }, planks: 2 }).feasible, false)
assert.strictEqual(audit1655BedCraftDecision({ woolByColor: { white_wool: 3 }, planks: 6, hasBed: true }).feasible, false)
assert.strictEqual(audit1655BedCraftDecision({}).feasible, false)
// Wiring: total-wool feasibility is gone from ensureBasics; gather
// verdict reaches only the craftIronGear wrapper; offhand slot counts.
assert.ok(!src.includes('const _bedFeasible = woolCount >= 3'), 'no total-wool bed feasibility')
assert.ok(src.includes('const _bedFeasible = _bed1655.feasible'), 'same-color bed feasibility wired')
assert.ok(src.includes('__toolCraftGatherReason'), 'gather verdict recorded')
assert.ok(src.includes('globalThis.__toolCraftDeferred || globalThis.__toolCraftGatherReason'), 'iron wrapper defers on gather verdict')
assert.ok(src.includes('[5, 6, 7, 8, 45]'), 'offhand shield counts as owned gear')
console.log('test-audit1655-mixed-wool-bed-table-trip PASS')
