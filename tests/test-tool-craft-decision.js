// TOOL_CRAFT_DECISION_V1: crafting a tool is a scored agent decision
// (need/durability/planned use/material scarcity/reserve/chest alternative/
// danger/hunger vs defer/retrieve/gather), not a hardcoded craft order.
const fs = require('fs'); const assert = require('assert'); const path = require('path')
const src = fs.readFileSync(path.join(__dirname, '../src/bot/bot.js'), 'utf8')
function extract (name) { const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n}')); assert.ok(m, name); return eval('(' + m[0].replace('function ' + name, 'function') + ')') }
const craftToolDecision = extract('craftToolDecision')
const pick = (over = {}) => ({ id: 'stone_pickaxe', name: 'stone_pickaxe', category: 'pickaxe', feasible: true, valueBonus: 2, unlockValue: 2, useSoon: 8, cost: { cobble: 3, sticks: 2 }, ...over })
const axe = (over = {}) => ({ id: 'stone_axe', name: 'stone_axe', category: 'axe', feasible: true, combatValue: 1, useSoon: 5, cost: { cobble: 3, sticks: 2 }, ...over })
const surplus = { cobble: 255, planks: 64, sticks: 16, iron: 0, leather: 0, wool: 0, logs: 8 }

// Missing pickaxe + surplus materials: craft it, ranked first.
let d = craftToolDecision([pick(), axe()], { surplus, hunger: 20, hp: 20, danger: 0 })
assert.strictEqual(d.crafts[0].id, 'stone_pickaxe'); assert.ok(d.crafts[0].shouldCraft, d.reason)

// Cobble only enough for one: pickaxe outranks axe (reserve/opportunity
// cost), axe score drops vs surplus case -- order is scored, not fixed.
const scarce = craftToolDecision([pick(), axe({ reserveConflict: 2.5 })], { surplus: { ...surplus, cobble: 3 }, hunger: 20, hp: 20, danger: 0 })
assert.strictEqual(scarce.crafts[0].id, 'stone_pickaxe')
assert.ok(scarce.crafts.find(c => c.id === 'stone_axe').score < d.crafts.find(c => c.id === 'stone_axe').score)

// Spare pickaxe: healthy carried one + scarce cobble + hunger/danger ->
// defer wins; worn carried one + surplus + mining planned -> craft spare.
const spare = over => pick({ id: 'stone_pickaxe_spare', spare: true, owned: 1, categoryOwned: 1, useSoon: 7, ...over })
d = craftToolDecision([spare({ bestDurabilityFrac: 0.95 })], { surplus: { ...surplus, cobble: 12 }, hunger: 2, hp: 12, danger: 5 })
assert.ok(!d.crafts[0].shouldCraft, 'healthy spare deferred: ' + d.reason)
d = craftToolDecision([spare({ bestDurabilityFrac: 0.04 })], { surplus, hunger: 20, hp: 20, danger: 0 })
assert.ok(d.crafts[0].shouldCraft, 'worn spare crafted: ' + d.reason)

// Chest alternative nearby + scarce materials: retrieve beats crafting.
d = craftToolDecision([pick()], { surplus: { ...surplus, cobble: 3, sticks: 2 }, hunger: 20, hp: 20, danger: 0, chestHas: { stone_pickaxe: 6 } })
assert.ok(d.crafts[0].retrieveBetter && !d.crafts[0].shouldCraft, d.reason)
assert.strictEqual(d.best.id, 'retrieve:stone_pickaxe')

// Infeasible candidate surfaces gather-materials, not a silent gate.
d = craftToolDecision([pick({ feasible: false, materialGap: 3 })], { surplus: { cobble: 0, planks: 0, sticks: 0 }, hunger: 20, hp: 20, danger: 0 })
assert.ok(d.options.some(o => o.id === 'gather:stone_pickaxe' && o.task === 'gatherWood'), d.reason)

// Shield vs iron pickaxe flips with context: combat danger -> shield first;
// safe mining plan -> iron pickaxe can outrank (no fixed iron order).
const shield = { id: 'shield', name: 'shield', category: 'shield', feasible: true, combatValue: 2, useSoon: 6, cost: { iron: 1, planks: 6 } }
const ironPick = { id: 'iron_pickaxe', name: 'iron_pickaxe', category: 'pickaxe', feasible: true, owned: 0, categoryOwned: 1, bestDurabilityFrac: 0.5, valueBonus: 2.5, unlockValue: 3, useSoon: 7, cost: { iron: 3, sticks: 2 } }
d = craftToolDecision([shield, ironPick], { surplus: { ...surplus, iron: 3 }, hunger: 20, hp: 20, danger: 6 })
assert.strictEqual(d.crafts[0].id, 'shield', d.reason)

// Low-value crafts (boat/fence) defer when planks are reserved/scarce,
// craft when surplus -- same candidate, different decision.
const boat = { id: 'boat', name: 'oak_boat', category: 'boat', feasible: true, useSoon: 2, cost: { planks: 5 }, reserveConflict: 2.5 }
d = craftToolDecision([boat], { surplus: { ...surplus, planks: 6 }, hunger: 3, hp: 20, danger: 3, nightExposed: true })
assert.ok(!d.crafts[0].shouldCraft, 'boat deferred when scarce/hungry: ' + d.reason)
d = craftToolDecision([{ ...boat, reserveConflict: 0, useSoon: 8 }], { surplus, hunger: 20, hp: 20, danger: 0 })
assert.ok(d.crafts[0].shouldCraft, 'boat crafted for water travel with surplus: ' + d.reason)

// Hunger 1 underground with no pickaxe: escape need still crafts.
d = craftToolDecision([pick()], { surplus, hunger: 1, hp: 20, danger: 0 })
assert.ok(d.crafts[0].shouldCraft, d.reason)

// Wiring: ensureBasics ranked execution + dig-path comparison + defer is
// a policy decision in craftChain, not a failure.
assert.ok(src.includes('liveCraftToolDecision(_craftCands'), 'ensureBasics scored')
assert.ok(src.includes("log('[tool craft decision] crafting'"), 'ranked execution logged')
assert.ok(src.includes('_ta.best.id !== \'craft-first\''), 'dig path compares craft vs hand-dig/defer')
assert.ok(src.includes('__toolCraftDeferred'), 'defer not counted as craftChain failure')
console.log('test-tool-craft-decision PASS')
