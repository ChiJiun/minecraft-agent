// AUDIT0225_SEAL_MATERIAL_CRAFT_PRICING_V1: last seal blocks vs a furnace
// with nothing to smelt, priced continuously (diminishing seal-stock value
// x night/hostile/low-hp exposure), no reserve floor.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return eval('(' + m[0].replace('function ' + name, 'function') + ')') }
const craftToolDecision = extract('craftToolDecision')
const furnace = over => ({ id: 'furnace', name: 'furnace', category: 'furnace', feasible: true, useSoon: 1.5, smeltable: 0, cost: { cobble: 8 }, ...over })

// Replay 2026-12-26 02:27: night sealed, hp6.57, food12, hostiles ~11
// (danger 2.1 incl. low-hp), seal stock cobble8+birch_planks4=12, nothing
// smeltable. Was score 6.39 > defer 2.6 and crafted; now defer wins.
let d = craftToolDecision([furnace()], { surplus: { cobble: 8, planks: 4 }, hunger: 12, hp: 6.57, danger: 2.1, night: true, sealBlocks: 12 })
assert.ok(!d.crafts[0].shouldCraft, 'replay defers: ' + d.reason)
assert.ok(d.crafts[0].sealPenalty > 2, 'seal penalty priced: ' + d.crafts[0].reason)
assert.ok(d.crafts[0].reason.includes('AUDIT0225 seal-stock'), d.crafts[0].reason)

// Same night/low-hp but surplus seal stock: penalty collapses, crafts.
d = craftToolDecision([furnace()], { surplus: { cobble: 128, planks: 64 }, hunger: 12, hp: 6.57, danger: 2.1, night: true, sealBlocks: 192 })
assert.ok(d.crafts[0].shouldCraft, 'surplus crafts: ' + d.reason)
assert.ok(d.crafts[0].sealPenalty < 0.3, 'surplus penalty small: ' + d.crafts[0].sealPenalty)

// Raw food carried (immediate use) + moderate stock, safe day: crafts.
d = craftToolDecision([furnace({ useSoon: 7.1, smeltable: 4 })], { surplus: { cobble: 24, planks: 8 }, hunger: 8, hp: 20, danger: 0, night: false, sealBlocks: 32 })
assert.ok(d.crafts[0].shouldCraft, 'raw food crafts: ' + d.reason)

// Raw food at night low-hp with only the last cobble: seal value still
// competes; score strictly below the safe-day raw-food case.
const nightRaw = craftToolDecision([furnace({ useSoon: 7.1, smeltable: 4 })], { surplus: { cobble: 8, planks: 4 }, hunger: 8, hp: 6.57, danger: 2.1, night: true, sealBlocks: 12 })
assert.ok(nightRaw.crafts[0].score < d.crafts[0].score, 'exposure discounts: ' + nightRaw.reason)

// A pickaxe (unlocks more cobble) still crafts from scarce stock at night.
const pick = { id: 'stone_pickaxe', name: 'stone_pickaxe', category: 'pickaxe', feasible: true, valueBonus: 2, unlockValue: 2, useSoon: 6, cost: { cobble: 3, sticks: 2 } }
d = craftToolDecision([pick], { surplus: { cobble: 8, planks: 4, sticks: 8 }, hunger: 12, hp: 6.57, danger: 2.1, night: true, sealBlocks: 12 })
assert.ok(d.crafts[0].shouldCraft, 'pickaxe still crafts: ' + d.reason)

// No sealBlocks in ctx (legacy callers/tests): no penalty, unchanged.
d = craftToolDecision([furnace({ useSoon: 4 })], { surplus: { cobble: 8 }, hunger: 12, hp: 6.57, danger: 2.1 })
assert.strictEqual(d.crafts[0].sealPenalty, 0)

// Wiring: live ctx passes seal stock + night; furnace useSoon scales with
// smeltable stock; queued cook does not boost an empty furnace.
assert.ok(src.includes('sealBlocks: sealingMaterialOrder(sealingCountsNow())'), 'live sealBlocks wiring')
assert.ok(src.includes("c.category === 'furnace' && (c.smeltable ?? 1) > 0"), 'cook boost gated on smeltable')
assert.ok(src.includes('AUDIT0225_SEAL_MATERIAL_CRAFT_PRICING_V1'), 'marker')
console.log('test-audit0225-seal-material-craft-pricing PASS')
