// ORGANIZE_V2: category/fragmentation/transfer-plan/merge/sort
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('ORGANIZE_V2'))
// ORGANIZE_NIGHT_CHEST_V1 regression: carried chest placed locally before night-shelter deferral
assert(src.includes('ORGANIZE_NIGHT_CHEST_V1'))
assert(src.indexOf("placeCarriedChest('old chest '") < src.indexOf("night tradeoff chooses shelter, do not go"),
  'carried-chest placement must precede mustShelter return null')
assert(src.includes("count('raw_copper') - 16"), 'raw copper excess counts toward storage trigger')
assert(src.includes("!canCraftLocalChest() /* ORGANIZE_NIGHT_CHEST_V1b"), 'organize may deposit locally at night when carrying or able to craft a chest')
assert(src.includes('night shelter local chest (crafted)'), 'crafted local chest path exists for no-carried-chest night excess')
for (const k of ['placeCarriedChest', 'keep bulk underground for chest storage', 'chest tidy', 'chest organize plan'])
  assert(src.includes(k), k)
const a = src.indexOf('function itemCategory')
const b = src.indexOf('async function organizeHotbar', a)
assert(a > 0 && b > a)
const LOGS = ['oak_log','birch_log','spruce_log','jungle_log','acacia_log','dark_oak_log','mangrove_log','cherry_log','pale_oak_log']
const PLANKS = LOGS.map(l => l.replace('_log', '_planks'))
const COOKED_FOODS = ['cooked_beef','cooked_porkchop','cooked_chicken','cooked_mutton','cooked_rabbit','cooked_cod','cooked_salmon','bread','baked_potato']
const RAW_FOOD_ITEMS = ['beef','porkchop','chicken','mutton','rabbit','cod','salmon','potato']
const _fn = src.match(/const FOOD_NUTRITION = \{[^}]*\}/); assert(_fn); eval(_fn[0].replace('const FOOD_NUTRITION', 'globalThis.FOOD_NUTRITION'))
const _fsd = src.slice(src.indexOf('function foodValueOfCounts'), src.indexOf('function foodReserve')); eval(_fsd) // FOOD_INFO_V1
const sleep = async () => {}
const log = () => {}
// simulate mineflayer moveSlotItem merge/swap on a slots array
let simSlots = []
const bot = { moveSlotItem: async (srcIdx, dstIdx) => {
  const s = simSlots[srcIdx]; const d = simSlots[dstIdx]
  if (!s) return
  if (!d) { simSlots[dstIdx] = s; simSlots[srcIdx] = null; return }
  const ss = s.stackSize || 64
  if (s.name === d.name && JSON.stringify(s.nbt || '') === JSON.stringify(d.nbt || '') && ss > 1) {
    const move = Math.min(s.count, ss - d.count)
    d.count += move; s.count -= move
    if (s.count <= 0) simSlots[srcIdx] = null
    return
  }
  simSlots[srcIdx] = d; simSlots[dstIdx] = s
} }
eval(src.slice(a, b))

// categories ordered valuables < gear < food < wood < utility < farm < blocks < junk
assert(itemCategory('diamond') < itemCategory('iron_pickaxe'))
assert(itemCategory('iron_pickaxe') < itemCategory('cooked_beef'))
assert(itemCategory('cooked_beef') < itemCategory('beef'))
assert(itemCategory('oak_log') < itemCategory('crafting_table'))
assert(itemCategory('wheat_seeds') < itemCategory('cobblestone'))
assert(itemCategory('cobblestone') < itemCategory('rotten_flesh'))
assert.strictEqual(organizeStackSize('egg'), 16)
assert.strictEqual(organizeStackSize('iron_pickaxe'), 1)

// fragmentation: split stacks + inversions + duplicate gear scores high; tidy scores low
const messy = Array(45).fill(null)
messy[9] = { name: 'rotten_flesh', count: 3 }; messy[10] = { name: 'cobblestone', count: 20 }
messy[11] = { name: 'cobblestone', count: 15 }; messy[12] = { name: 'diamond', count: 2 }
messy[13] = { name: 'stone_pickaxe', count: 1 }; messy[14] = { name: 'iron_pickaxe', count: 1 }
messy[15] = { name: 'cooked_beef', count: 2 }; messy[16] = { name: 'cooked_beef', count: 3 }
const fm = organizeFragmentation(messy)
assert(fm.duplicatePartialGroups >= 2, JSON.stringify(fm))
assert(fm.duplicateGear >= 1 && fm.junkSlots === 1 && fm.inversions > 0)
const tidy = Array(45).fill(null)
tidy[9] = { name: 'diamond', count: 2 }; tidy[10] = { name: 'iron_pickaxe', count: 1 }
tidy[11] = { name: 'cooked_beef', count: 5 }; tidy[12] = { name: 'cobblestone', count: 35 }
assert(organizeFragmentation(tidy).score < fm.score)
assert.strictEqual(organizeFragmentation(tidy).duplicatePartialGroups, 0)

// transfer plan: keep best gear, deposit duplicates/valuables/excess, never junk
const plan = organizeTransferPlan(
  { diamond: 3, iron_pickaxe: 1, stone_pickaxe: 2, wooden_pickaxe: 1, cooked_beef: 10, beef: 9,
    crafting_table: 2, furnace: 1, oak_log: 20, birch_log: 4, oak_planks: 30, wheat_seeds: 40,
    cobblestone: 80, dirt: 20, gravel: 12, rotten_flesh: 5, white_wool: 10, torch: 20, coal: 20 },
  { cooked_porkchop: 2, shield: 1, iron_sword: 1, stone_sword: 1, torch: 8, white_bed: 1, oak_boat: 1 },
  { chestFreeSlots: 27, freeSlots: 6 })
const dep = Object.fromEntries(plan.deposit); const wd = Object.fromEntries(plan.withdraw)
assert.strictEqual(dep.diamond, 3)
assert.strictEqual(dep.stone_pickaxe, 2); assert.strictEqual(dep.wooden_pickaxe, 1); assert(!dep.iron_pickaxe)
assert(dep.cooked_beef >= 4 && dep.cooked_beef <= 9, 'FOOD_INFO_V1 deposit by slot/death-loss value, got ' + dep.cooked_beef)
assert.strictEqual(dep.beef, 5) // raw keep 4
assert.strictEqual(dep.crafting_table, 1); assert(!dep.furnace)
assert.strictEqual((dep.oak_log || 0) + (dep.birch_log || 0), 12) // logs total keep 12
assert.strictEqual(dep.oak_planks, 6); assert.strictEqual(dep.wheat_seeds, 24)
assert.strictEqual(dep.cobblestone, 48); assert.strictEqual(dep.dirt, 4); assert.strictEqual(dep.gravel, 12)
assert(!dep.rotten_flesh, 'junk never deposited')
assert.strictEqual(dep.white_wool, 4); assert.strictEqual(dep.torch, 4); assert.strictEqual(dep.coal, 4)
assert.strictEqual(wd.shield, 1); assert.strictEqual(wd.iron_sword, 1); assert(!wd.stone_sword, 'best sword only')
assert.strictEqual(wd.white_bed, 1); assert.strictEqual(wd.oak_boat, 1)
assert(!wd.cooked_porkchop, 'carried food value already covers eating need')

// withdraw food/gear when missing; cleanup junk only when chest nearly full
const plan2 = organizeTransferPlan({ cobblestone: 10 },
  { cooked_beef: 6, bread: 4, stone_pickaxe: 1, torch: 20, rotten_flesh: 9 },
  { chestFreeSlots: 2, freeSlots: 10 })
const wd2 = Object.fromEntries(plan2.withdraw)
assert((wd2.cooked_beef || 0) + (wd2.bread || 0) >= 1, 'FOOD_INFO_V1 withdraw by hunger-value need, got ' + JSON.stringify(wd2))
assert.strictEqual(wd2.stone_pickaxe, 1); assert.strictEqual(wd2.torch, 16)
assert.deepStrictEqual(plan2.cleanupWithdraw, [['rotten_flesh', 9]])
const plan3 = organizeTransferPlan({}, { rotten_flesh: 9 }, { chestFreeSlots: 20, freeSlots: 10 })
assert.strictEqual(plan3.cleanupWithdraw.length, 0, 'no junk搬运 when chest has room')

// chest capacity: valuables first, low-value skipped/partial instead of whole-batch fail
const plan4 = organizeTransferPlan({ diamond: 2, poppy: 64, dandelion: 64, cobblestone: 64 },
  { cobblestone: 60 }, { chestFreeSlots: 1, freeSlots: 5 })
const dep4 = Object.fromEntries(plan4.deposit)
assert.strictEqual(dep4.diamond, 2, 'valuables fit first')
assert(plan4.depositSkipped.length >= 1, 'overflow reported, not silently dropped')

// merge generic: eggs cap 16, tools never merge, different NBT never merges
;(async () => {
  simSlots = [{ name: 'egg', count: 10, stackSize: 16 }, { name: 'egg', count: 10, stackSize: 16 },
    { name: 'iron_pickaxe', count: 1, stackSize: 1 }, { name: 'iron_pickaxe', count: 1, stackSize: 1 },
    { name: 'diamond_sword', count: 1, stackSize: 1, nbt: { a: 1 } }, { name: 'cobblestone', count: 20 },
    { name: 'cobblestone', count: 30 }, null]
  const r = await mergeStacksGeneric(i => simSlots[i], simSlots.map((_, i) => i), 'test')
  assert(simSlots.some(i => i && i.name === 'egg' && i.count === 16), 'egg merged to 16 cap')
  assert.strictEqual(simSlots.filter(i => i && i.name === 'iron_pickaxe').length, 2, 'tools not merged')
  assert(simSlots.some(i => i && i.name === 'cobblestone' && i.count === 50), 'cobble merged into one stack')
  assert(r.freed >= 1)

  // sort generic: category order to the front
  simSlots = [{ name: 'rotten_flesh', count: 1 }, { name: 'cobblestone', count: 10 },
    { name: 'cooked_beef', count: 2 }, { name: 'diamond', count: 1 },
    { name: 'iron_pickaxe', count: 1 }, null, null]
  const moves = await sortSlotsGeneric(i => simSlots[i], simSlots.map((_, i) => i), 'test', 20)
  const names = simSlots.filter(Boolean).map(i => i.name)
  assert.deepStrictEqual(names, ['diamond', 'iron_pickaxe', 'cooked_beef', 'cobblestone', 'rotten_flesh'], names.join(','))
  assert(moves > 0)
  console.log('test-organize-v2 PASS')
})().catch(e => { console.error(e); process.exit(1) })
