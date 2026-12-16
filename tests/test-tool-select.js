// TOOL_SELECT_V1 + WRONG_TOOL_UNEQUIP_V1: correct tool per block category;
// when no correct tool is carried, never mine stone with an axe (viewer
// danmaku 2026-12-16) -- filter caller fallbacks and unequip wrong tools.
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
const toolSelectDecision = extract('toolSelectDecision')
const toolCategoryOf = extract('toolCategoryOf')
const wrongToolDecision = extract('wrongToolDecision')

// Existing TOOL_SELECT_V1 behaviour: lowest sufficient tier, harvest gate.
let d = toolSelectDecision('stone', 'mineable/pickaxe', null, [{ name: 'iron_pickaxe' }, { name: 'stone_pickaxe' }, { name: 'stone_axe' }])
assert.strictEqual(d.tool, 'stone_pickaxe')
d = toolSelectDecision('coal_ore', 'mineable/pickaxe', ['wooden_pickaxe', 'stone_pickaxe'], [{ name: 'stone_axe' }])
assert.strictEqual(d.ok, false, 'no harvest tool -> skip ore')
d = toolSelectDecision('oak_log', 'mineable/axe', null, [{ name: 'stone_axe' }, { name: 'stone_pickaxe' }])
assert.strictEqual(d.tool, 'stone_axe')

// The reported defect: no pickaxe carried, axe in hand, escape tool list
// includes stone_axe as fallback -> axe must be unequipped, not equipped.
assert.strictEqual(toolCategoryOf('stone_axe'), 'axe')
assert.strictEqual(toolCategoryOf('dirt'), null)
let w = wrongToolDecision({ category: 'pickaxe', heldName: 'stone_axe', toolNames: ['iron_pickaxe', 'stone_pickaxe', 'stone_axe'] })
assert.strictEqual(w.unequip, true, 'axe in hand for stone -> unequip')
assert.deepStrictEqual(w.equipCandidates, ['iron_pickaxe', 'stone_pickaxe'], 'axe filtered from fallback list')
// Correct tool in hand: keep it. Wood with axe: keep. Leaves with sword: keep.
assert.strictEqual(wrongToolDecision({ category: 'pickaxe', heldName: 'stone_pickaxe' }).unequip, false)
assert.strictEqual(wrongToolDecision({ category: 'axe', heldName: 'stone_axe' }).unequip, false)
assert.strictEqual(wrongToolDecision({ category: 'shears', heldName: 'stone_sword' }).unequip, false)
// Non-tool in hand / no category: nothing to unequip, caller list preserved.
assert.strictEqual(wrongToolDecision({ category: 'pickaxe', heldName: 'dirt' }).unequip, false)
w = wrongToolDecision({ category: null, heldName: 'stone_axe', toolNames: ['stone_axe'] })
assert.strictEqual(w.unequip, false)
assert.deepStrictEqual(w.equipCandidates, ['stone_axe'])

// Wiring: unequip in equipToolForBlock, filtered fallback in digBlockInner,
// direct ceiling digs no longer equipBest an axe fallback.
const equip = src.slice(src.indexOf('async function equipToolForBlock'), src.indexOf('let digChain'))
assert.ok(equip.includes("bot.unequip('hand')") && equip.includes('unequip wrong tool'), 'unequip wired')
const dig = src.slice(src.indexOf('async function digBlockInner'), src.indexOf('async function collectDrops'))
assert.ok(dig.includes('equipCandidates'), 'digBlockInner filters caller tool list')
assert.ok(!src.includes("equipBest(['iron_pickaxe', 'stone_pickaxe', 'stone_axe'])"), 'no direct axe fallback equip')
assert.ok(src.includes('equipToolForBlock(still, { escape: true })'), 'ceiling dig uses tool selection')
console.log('test-tool-select PASS')
