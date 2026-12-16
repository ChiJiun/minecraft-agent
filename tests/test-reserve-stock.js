// RESERVE_STOCK_V1: safety stock = carry+chest, deficit+burn continuous
// scoring (no binary gates). Opportunistic need, queue/env scores and
// chest deposit/withdraw all follow the same reserve decision.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

const targetsM = src.match(/const RESERVE_TARGETS = \{[\s\S]*?\n\}/)
const decM = src.match(/function reserveStockDecision[\s\S]*?\n\}/)
assert.ok(targetsM && decM, 'reserve decision exists')
const decide = eval(targetsM[0] + '; (' + decM[0].replace('function reserveStockDecision', 'function') + ')')
const full = { wood: { carry: 12, chest: 12 }, stone: { carry: 32, chest: 32 }, coal: { carry: 16, chest: 16 },
  iron: { carry: 6, chest: 18 }, torch: { carry: 16, chest: 16 }, // FOOD_INFO_V1 food excluded, no quota
  blocks: { carry: 32, chest: 32 }, stick: { carry: 8, chest: 8 }, chestKnown: true }

// full stock: no deficits, opportunistic need at floor, no deposit pressure
let d = decide(full)
assert.strictEqual(d.deficits.length, 0, JSON.stringify(d.summary))
assert.strictEqual(d.need.wood, 0.15); assert.strictEqual(d.depositScore, 0)

// empty: every category deficit, need near max, top task suggested
d = decide({ chestKnown: false })
assert.strictEqual(d.deficits.length, 7) // FOOD_INFO_V1 food not a material target
assert.ok(d.need.wood >= 1.9 && d.need.iron >= 1.9, JSON.stringify(d.need))
assert.ok(d.top && d.top.task, 'top deficit has task')

// chest stock counts: carry empty but chest full is not a gathering deficit
d = decide({ ...full, wood: { carry: 0, chest: 24 } })
assert.strictEqual(d.items.wood.deficit, 0)
assert.ok(d.items.wood.carryDeficit > 0, 'carry refill still visible')

// burn raises effective target: same stock, faster consumption -> more need
const calm = decide({ ...full, torch: { carry: 16, chest: 16, burn: 0 } })
const burning = decide({ ...full, torch: { carry: 16, chest: 16, burn: 32 } })
assert.ok(burning.items.torch.effTarget > calm.items.torch.effTarget)
assert.ok(burning.need.torch > calm.need.torch)

// carry excess with chest room -> deposit score; chest full -> no pressure
d = decide({ ...full, stone: { carry: 64, chest: 0 }, wood: { carry: 24, chest: 0 } })
assert.ok(d.depositScore >= 18, 'depositScore ' + d.depositScore)
d = decide({ ...full, stone: { carry: 64, chest: 64 } })
assert.strictEqual(d.depositScore, 0)

// half stock scores between empty and full (continuous, not binary)
const half = decide({ ...full, iron: { carry: 3, chest: 9 } })
assert.ok(half.need.iron > 0.15 && half.need.iron < 1.9)
assert.ok(half.items.iron.score > 0 && half.items.iron.score < decide({}).items.iron.score)

// wiring: opportunistic, env scores, queue, state, chest remake withdraw
assert.ok(src.includes("const _reserve = reserveStock() // RESERVE_STOCK_V1"), 'opportunistic uses reserve')
assert.ok(src.includes("_reserve.need.coal") && src.includes("_reserve.need.iron"), 'ore need weighted')
assert.ok(src.includes("reserve: (typeof reserveStock === 'function'"), 'env snapshot carries reserve')
assert.ok(src.includes("'material prep gap:' + _rs.reason"), 'planQueue pushes deficit task')
assert.ok(src.includes('reserveStock: (typeof reserveStock'), 'state exposes reserveStock')
assert.ok(src.includes('RESERVE_STOCK_V1'), 'chest withdraw remake materials')
assert.ok(src.includes('memory.reserveBurn'), 'consumption tracking persisted')

console.log('test-reserve-stock PASS')
