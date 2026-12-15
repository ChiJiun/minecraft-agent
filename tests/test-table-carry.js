// TABLE_CARRY_V1: one base crafting table stays, roadside/temp tables are
// dug back into inventory instead of being left along the road.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

const decM = src.match(/function tableCarryDecision[\s\S]*?\n}/)
assert.ok(decM, 'tableCarryDecision exists')
const decide = eval('(' + decM[0].replace('function tableCarryDecision', 'function') + ')')

assert.strictEqual(decide({ isHome: true }).action, 'keepHome', 'base table kept')
assert.strictEqual(decide({ nearBase: true, hasHome: false }).action, 'adoptHome', 'first table near base becomes the one base table')
assert.strictEqual(decide({ nearBase: true, hasHome: true }).action, 'reclaim', 'extra table near base reclaimed, only one stays')
assert.strictEqual(decide({}).action, 'reclaim', 'roadside temp table dug back into inventory')
assert.strictEqual(decide({ sheltered: true }).action, 'defer', 'sealed shelter table not dug (would open wall)')
assert.strictEqual(decide({ inWater: true }).action, 'defer', 'in-water table deferred')
assert.strictEqual(decide({ hostileDist: 4 }).action, 'defer', 'hostile close defers reclaim')

// Wiring: placement no longer moves memory.base to a roadside table.
assert.ok(!src.includes("memory.base = { x: target.x, y: target.y, z: target.z }; saveMemory()"),
  'ensureTable placement must not overwrite memory.base')
assert.ok(src.includes("markTablePlaced(target, 'Place beside me')"), 'placed table marked temp/home')
assert.ok(src.includes("markTablePlaced(near[0], 'Claim old roadside table')"), 'stray road table adopted for reclaim')
assert.ok(src.includes("reclaimTempTable('Crafting chain ended')"), 'reclaim after crafting chain')
assert.ok(src.includes("reclaimTempTable('Skill end:' + name)"), 'reclaim at skill end')
assert.ok(src.includes('_tablePosEq(pt, memory.tableHome)'), 'salvage protects home table')
console.log('test-table-carry PASS')
