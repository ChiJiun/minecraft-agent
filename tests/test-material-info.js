// MATERIAL_INFO_V1: no material stocking requirement number (same principle
// as FOOD_INFO_V1). Stock is facts (carry/chest/total, burn, uses from real
// recipe costs) + continuous marginal value decaying with stock.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('MATERIAL_INFO_V1'))
assert(!src.includes('RESERVE_TARGETS'), 'no material target/carry quota table')
assert(!/effTarget|carryTarget|carryDeficit|carryExcess|stockGap/.test(src), 'no target/deficit quota fields in decision path')
assert(!src.includes('top torches up to'), 'no torch top-up quota wording')
assert(!src.includes('safety stock full'), 'no hard full point')
assert(src.includes('no material quota exists'), 'brief/summary says no quota')
assert(src.includes('material stock facts'), 'brief presents stock facts')
assert(src.includes('recipe cost 8 planks'), 'recipe costs stated as mechanism facts')
const a = src.indexOf('const MATERIAL_STOCK_INFO'); const b = src.indexOf('function _chestSum', a)
assert(a > 0 && b > a); eval(src.slice(a, b).replace('const reserveStockDecision', 'globalThis.reserveStockDecision'))
const decide = materialStockDecision
assert.strictEqual(reserveStockDecision, decide, 'compat alias')

// empty: marginal value highest, need near max, top task suggested
const empty = decide({ chestKnown: false })
assert.strictEqual(empty.ranked.length, 7, 'seven material kinds, food excluded')
assert(empty.need.wood >= 1.9 && empty.need.iron >= 1.9, JSON.stringify(empty.need))
assert(empty.top && empty.top.task, 'top marginal kind has task')
assert.strictEqual(empty.depositScore, 0, 'nothing carried, nothing to deposit')

// marginal decays continuously with stock, never a cliff or hard full point
const some = decide({ wood: { carry: 6, chest: 6 }, iron: { carry: 3, chest: 6 }, chestKnown: true, chestDist: 8 })
const lots = decide({ wood: { carry: 48, chest: 96 }, iron: { carry: 24, chest: 48 }, chestKnown: true, chestDist: 8 })
assert(empty.items.wood.marginalValue > some.items.wood.marginalValue &&
       some.items.wood.marginalValue > lots.items.wood.marginalValue, 'wood marginal decays')
assert(lots.items.wood.marginalValue > 0, 'value decays toward zero, no full point')
assert(empty.need.iron > some.need.iron && some.need.iron > lots.need.iron, 'opportunistic need decays')
assert(lots.need.wood >= 0.15 && lots.need.wood < 0.3, 'need floor for zero-detour pickup')

// chest stock counts (discounted by distance): carry empty, chest stocked
// has lower marginal than truly empty; far chest counts less than near chest
const chestNear = decide({ wood: { carry: 0, chest: 24 }, chestKnown: true, chestDist: 4 })
const chestFar = decide({ wood: { carry: 0, chest: 24 }, chestKnown: true, chestDist: 160 })
assert(chestNear.items.wood.marginalValue < empty.items.wood.marginalValue, 'chest stock is real stock')
assert(chestFar.items.wood.marginalValue > chestNear.items.wood.marginalValue, 'far chest discounted')
assert(chestNear.items.wood.retrieveScore > 0, 'chest wood retrievable when carry is empty')

// burn raises marginal value at the same stock (recent consumption matters)
const calm = decide({ torch: { carry: 16, chest: 16, burn: 0 }, chestKnown: true })
const burning = decide({ torch: { carry: 16, chest: 16, burn: 26 }, chestKnown: true })
assert(burning.items.torch.marginalValue > calm.items.torch.marginalValue, 'burn raises marginal')
assert(burning.need.torch > calm.need.torch)

// uses come from real recipe costs
assert(decide({ wood: { carry: 2, chest: 0 } }).items.wood.uses.includes('8 planks = 1 chests'), 'wood uses')
assert(decide({ coal: { carry: 2, chest: 0 } }).items.coal.uses.includes('smelts 16'), 'coal uses')
assert(decide({ iron: { carry: 24, chest: 0 } }).items.iron.uses.includes('full armor(24)'), 'iron uses')
assert(decide({ blocks: { carry: 10, chest: 0 } }).items.blocks.uses.includes('pillar 10'), 'blocks uses')
assert(decide({ torch: { carry: 5, chest: 0 } }).items.torch.uses.includes('light 14'), 'torch uses')

// deposit score: slot pressure + carried bulk/death-drop value, no excess quota
const loaded = { stone: { carry: 64, chest: 0 }, wood: { carry: 24, chest: 0 }, coal: { carry: 32, chest: 0 }, chestKnown: true, chestDist: 8 }
assert(decide({ ...loaded, freeSlots: 0 }).depositScore > decide({ ...loaded, freeSlots: 20 }).depositScore,
  'slot pressure raises deposit value')
assert(decide({ ...loaded, freeSlots: 4 }).depositScore >= 18, 'loaded pack deposit score ' + decide({ ...loaded, freeSlots: 4 }).depositScore)
assert(decide({ stone: { carry: 4, chest: 0 }, freeSlots: 20, chestKnown: true }).depositScore < 18,
  'light pack has low deposit value')

// summary presents facts for every kind and states no quota
for (const label of ['wood', 'stone', 'coal', 'iron', 'torches', 'building blocks', 'sticks'])
  assert(empty.summary.includes(label), 'summary includes ' + label)
assert(empty.summary.includes('no material quota exists'))
assert(!/\d+\/\d+/.test(empty.summary.replace(/2 planks -> 4|1 coal = 8|1 stick \+ 1 coal = 4/g, '')), 'no total/target fractions: ' + empty.summary)

// wiring: opportunistic need, env scores, queue, brief, info-memory, KB check
assert(src.includes('const _reserve = reserveStock() // MATERIAL_INFO_V1'), 'opportunistic uses marginal need')
assert(src.includes('_reserve.need.coal') && src.includes('_reserve.need.iron'), 'ore need weighted by marginal')
assert(!src.includes('_reserve.need.food') && !src.includes('items.food.deficit'), 'food priced by food marginal, no stale reserve food')
assert(src.includes("'material marginal value:' + _rs.reason"), 'planQueue pushes by marginal value')
assert(src.includes('reserveStock: (typeof reserveStock'), 'state exposes material stock')
assert(src.includes("add('material-stock-marginal'"), 'KB check by marginal value')
assert(src.includes('materials = typeof reserveStock'), 'info-memory carries materials')
assert(src.includes('memory.reserveBurn'), 'burn tracking persisted')
console.log('test-material-info PASS emptyTop=' + empty.top.key + ' someWoodMarginal=' + some.items.wood.marginalValue + ' lotsWoodMarginal=' + lots.items.wood.marginalValue)
