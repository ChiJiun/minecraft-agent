// CRAFT_PICKAXE_FIRST_V1: no pickaxe + stone-type block -> craft a pickaxe
// before digging (stone first, wooden fallback), instead of axe/hand
// digging with no drop. Emergency (submerged low oxygen, hostile on a
// low-hp bot) still hand-digs/flees first.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

function extract (name) {
  const m = src.match(new RegExp('function ' + name + '[\\s\\S]*?\\n}'))
  assert.ok(m, name + ' exists')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const pickaxeCraftDecision = extract('pickaxeCraftDecision')

// Live case 2026-12-16: cobble 255, sticks 4, birch planks 5 + spruce 1,
// no table item, axe in hand -> stone pickaxe, craft table from birch.
let d = pickaxeCraftDecision({ category: 'pickaxe', cobble: 255, sticks: 4, planks: 6, maxSamePlanks: 5, logs: 0, hp: 20, hostileDist: 99 })
assert.strictEqual(d.craft, true); assert.strictEqual(d.want, 'stone_pickaxe')

// No cobble yet, logs in hand -> wooden pickaxe (table+sticks+head budget).
d = pickaxeCraftDecision({ category: 'pickaxe', cobble: 0, sticks: 0, planks: 0, maxSamePlanks: 0, logs: 3, hp: 20, hostileDist: 99 })
assert.strictEqual(d.craft, true); assert.strictEqual(d.want, 'wooden_pickaxe')

// Cobble but no sticks/planks/logs: cannot craft, missing named (not axe-dig).
d = pickaxeCraftDecision({ category: 'pickaxe', cobble: 10, sticks: 0, planks: 0, maxSamePlanks: 0, logs: 0, hp: 20, hostileDist: 99 })
assert.strictEqual(d.craft, false); assert.ok(d.missing.join(' ').includes('sticks'))

// Table nearby + sticks: cobble alone is enough.
d = pickaxeCraftDecision({ category: 'pickaxe', cobble: 3, sticks: 2, planks: 0, maxSamePlanks: 0, logs: 0, tableNearby: true, hp: 20, hostileDist: 99 })
assert.strictEqual(d.craft, true); assert.strictEqual(d.want, 'stone_pickaxe')

// Already has a pickaxe / non-pickaxe block: never craft.
assert.strictEqual(pickaxeCraftDecision({ category: 'pickaxe', hasPickaxe: true, cobble: 99, sticks: 9 }).craft, false)
assert.strictEqual(pickaxeCraftDecision({ category: 'axe', cobble: 99, sticks: 9, planks: 9, maxSamePlanks: 9 }).craft, false)

// Emergency: submerged low oxygen, or hostile on low hp -> hand dig/flee.
d = pickaxeCraftDecision({ category: 'pickaxe', cobble: 10, sticks: 4, planks: 6, maxSamePlanks: 5, eyeInWater: true, oxygen: 6, hp: 20, hostileDist: 99 })
assert.strictEqual(d.craft, false); assert.strictEqual(d.reason, 'emergency-hand-dig-first')
d = pickaxeCraftDecision({ category: 'pickaxe', cobble: 10, sticks: 4, planks: 6, maxSamePlanks: 5, hp: 4, hostileDist: 3 })
assert.strictEqual(d.craft, false)
// Hostile far / full hp: still craft (bold, not a hard gate).
d = pickaxeCraftDecision({ category: 'pickaxe', cobble: 10, sticks: 4, planks: 6, maxSamePlanks: 5, hp: 20, hostileDist: 8 })
assert.strictEqual(d.craft, true)

// Wiring: digBlock crafts before enqueue, nested dig rejected during craft,
// ensureBasics stone-first with wooden fallback, any-tier pickaxe counts.
assert.ok(src.includes('await maybeCraftPickaxeBeforeDig(block, opts)'), 'digBlock crafts pickaxe first')
assert.ok(src.includes('__pickCraftActive'), 'craft reentrancy guard')
assert.ok(src.includes("[tool craft decision] crafting"), 'craft decision log')
const basics = src.slice(src.indexOf('async function ensureBasics'), src.indexOf('async function gatherLogs'))
// TOOL_CRAFT_DECISION_V1: stone vs wooden pickaxe is scored (stone carries
// valueBonus/unlock), not a fixed order; wooden remains a feasible candidate.
assert.ok(basics.includes("id: 'stone_pickaxe'") && basics.includes('valueBonus: 2'), 'stone pickaxe scored above wooden')
assert.ok(basics.includes("id: 'wooden_pickaxe'"), 'wooden pickaxe candidate when stone infeasible/scarce')
assert.ok(basics.includes('liveCraftToolDecision(_craftCands'), 'ensureBasics uses scored craft decision')
assert.ok(src.includes("const needPick = !inv().some(i => i.name.endsWith('_pickaxe'))"), 'any-tier needPick')
console.log('test-craft-pickaxe-first PASS')
