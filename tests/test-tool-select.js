// TOOL_SELECT_V1: block -> correct tool, harvest tier, durability reserve
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c) && fs.readFileSync(c, 'utf8').includes('toolSelectDecision')), 'utf8')
const seg = src.slice(src.indexOf('function toolSelectDecision'), src.indexOf('async function equipToolForBlock'))
const { toolSelectDecision } = new Function(seg + ';return {toolSelectDecision}')()
const I = (...names) => names.map(name => ({ name, durabilityLeft: 100 }))
const PICKS = ['wooden_pickaxe', 'stone_pickaxe', 'golden_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe']
// stone/coal: lowest sufficient pick, preserve iron/diamond durability
assert.strictEqual(toolSelectDecision('stone', 'mineable/pickaxe', PICKS, I('iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe')).tool, 'wooden_pickaxe')
assert.strictEqual(toolSelectDecision('coal_ore', 'mineable/pickaxe', PICKS, I('dirt', 'stick')).ok, false, 'coal ore hand/dirt dig = no drop, skip')
assert.strictEqual(toolSelectDecision('coal_ore', 'mineable/pickaxe', PICKS, I('dirt', 'stone_axe')).ok, false, 'axe on ore wrong')
// iron needs stone+, diamond/gold/redstone iron+, obsidian/debris diamond+
assert.strictEqual(toolSelectDecision('iron_ore', 'incorrect_for_wooden_tool', PICKS.slice(1).filter(n => n !== 'golden_pickaxe'), I('wooden_pickaxe')).ok, false)
assert.strictEqual(toolSelectDecision('iron_ore', 'incorrect_for_wooden_tool', ['stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe'], I('iron_pickaxe', 'stone_pickaxe')).tool, 'stone_pickaxe')
assert.strictEqual(toolSelectDecision('diamond_ore', 'incorrect_for_wooden_tool', ['iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe'], I('stone_pickaxe', 'iron_pickaxe')).tool, 'iron_pickaxe')
assert.strictEqual(toolSelectDecision('obsidian', 'incorrect_for_wooden_tool', ['diamond_pickaxe', 'netherite_pickaxe'], I('iron_pickaxe')).ok, false)
// axe wood, shovel dirt/sand, shears leaves/wool/cobweb, sword fallback cobweb
assert.strictEqual(toolSelectDecision('oak_log', 'mineable/axe', null, I('stone_pickaxe', 'stone_axe')).tool, 'stone_axe')
assert.strictEqual(toolSelectDecision('dirt', 'mineable/shovel', null, I('stone_axe', 'wooden_shovel')).tool, 'wooden_shovel')
assert.strictEqual(toolSelectDecision('sand', 'mineable/shovel', null, I('stone_pickaxe')).tool, null, 'no shovel hand ok')
assert.strictEqual(toolSelectDecision('oak_leaves', 'leaves;mineable/hoe', null, I('stone_sword', 'shears')).tool, 'shears')
assert.strictEqual(toolSelectDecision('white_wool', 'wool', null, I('shears')).tool, 'shears')
assert.strictEqual(toolSelectDecision('cobweb', 'coweb', ['wooden_sword', 'stone_sword', 'golden_sword', 'iron_sword', 'diamond_sword', 'netherite_sword', 'shears'], I('stone_pickaxe', 'stone_sword')).tool, 'stone_sword')
// durability reserve: nearly-broken lowest tier skipped if healthy alternative; golden last
assert.strictEqual(toolSelectDecision('stone', 'mineable/pickaxe', PICKS, [{ name: 'wooden_pickaxe', durabilityLeft: 1 }, { name: 'stone_pickaxe', durabilityLeft: 100 }]).tool, 'stone_pickaxe')
assert.strictEqual(toolSelectDecision('stone', 'mineable/pickaxe', PICKS, I('golden_pickaxe', 'iron_pickaxe')).tool, 'iron_pickaxe')
for (const k of ['TOOL_SELECT_V1', 'equipToolForBlock', '工具選擇', '工具不足跳過']) assert.ok(src.includes(k), k)
console.log('test-tool-select PASS')
