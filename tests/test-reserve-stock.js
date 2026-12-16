// MATERIAL_INFO_V1 (formerly RESERVE_STOCK_V1): material stock has no
// target/carry quota. Carry+chest counts, burn, recipe-cost uses and
// marginal value decaying with stock drive opportunistic need, queue/env
// scores and chest deposit/retrieve. Full coverage in test-material-info.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')
assert(!src.includes('RESERVE_TARGETS'), 'no quota table')
const a = src.indexOf('const MATERIAL_STOCK_INFO'); const b = src.indexOf('function _chestSum', a)
assert(a > 0 && b > a, 'material stock decision exists')
eval(src.slice(a, b).replace('const reserveStockDecision', 'globalThis.reserveStockDecision'))
const decide = materialStockDecision
const stocked = { wood: { carry: 12, chest: 12 }, stone: { carry: 32, chest: 32 }, coal: { carry: 16, chest: 16 },
  iron: { carry: 6, chest: 18 }, torch: { carry: 16, chest: 16 },
  blocks: { carry: 32, chest: 32 }, stick: { carry: 8, chest: 8 }, chestKnown: true, chestDist: 8, freeSlots: 12 }
let d = decide(stocked)
assert(d.need.wood < 0.6 && d.items.wood.marginalValue > 0, 'stocked: low but nonzero marginal, no full point')
d = decide({ chestKnown: false })
assert.strictEqual(d.ranked.length, 7)
assert(d.need.wood >= 1.9 && d.top && d.top.task, 'empty: high marginal, top task')
assert(decide({ ...stocked, wood: { carry: 0, chest: 24 } }).items.wood.marginalValue <
       decide({ ...stocked, wood: { carry: 0, chest: 0 } }).items.wood.marginalValue, 'chest stock counts')
const calm = decide({ ...stocked, torch: { carry: 16, chest: 16, burn: 0 } })
const burning = decide({ ...stocked, torch: { carry: 16, chest: 16, burn: 26 } })
assert(burning.items.torch.marginalValue > calm.items.torch.marginalValue, 'burn raises marginal')
assert(decide({ stone: { carry: 64, chest: 0 }, wood: { carry: 24, chest: 0 }, freeSlots: 2, chestKnown: true, chestDist: 8 }).depositScore >= 18, 'loaded pack deposit value')
assert(src.includes('const _reserve = reserveStock() // MATERIAL_INFO_V1'), 'opportunistic uses marginal need')
assert(src.includes('_reserve.need.coal') && src.includes('_reserve.need.iron'), 'ore need weighted')
assert(src.includes('reserve: (typeof reserveStock === \'function\''), 'env snapshot carries material stock')
assert(src.includes("'material marginal value:' + _rs.reason"), 'planQueue pushes by marginal value')
assert(src.includes('reserveStock: (typeof reserveStock'), 'state exposes material stock')
assert(src.includes('memory.reserveBurn'), 'burn tracking persisted')
console.log('test-reserve-stock PASS')
