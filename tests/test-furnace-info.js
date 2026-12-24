// FURNACE_INFO_V1 + GAME_RULES_INFO_V1: fuel/smelting/game-rule facts as
// information (burn seconds, items per fuel, recipes/XP, backlog vs fuel
// capacity, opportunity cost), no fuel quota.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('FURNACE_INFO_V1') && src.includes('GAME_RULES_INFO_V1'))
assert(src.includes('Furnace knowledge (FURNACE_INFO_V1, live facts not a quota)'), 'brief presents furnace facts')
assert(src.includes('furnace-fuel-info'), 'KB executable check wired')
assert(src.includes('furnaceBriefLine'), 'brief line assembled')
const a = src.indexOf('const FUEL_INFO'); const b = src.indexOf('function liveFurnaceInfo', a)
assert(a > 0 && b > a); eval(src.slice(a, b))
// fuel table mechanism facts
assert.strictEqual(fuelBurnSeconds('lava_bucket') / 10, 100)
assert.strictEqual(fuelBurnSeconds('coal_block') / 10, 80)
assert.strictEqual(fuelBurnSeconds('dried_kelp_block') / 10, 20)
assert.strictEqual(fuelBurnSeconds('blaze_rod') / 10, 12)
assert.strictEqual(fuelBurnSeconds('coal') / 10, 8)
assert.strictEqual(fuelBurnSeconds('charcoal') / 10, 8)
assert.strictEqual(fuelBurnSeconds('oak_log') / 10, 1.5)
assert.strictEqual(fuelBurnSeconds('oak_planks') / 10, 1.5)
assert.strictEqual(fuelBurnSeconds('oak_slab') / 10, 0.75)
assert.strictEqual(fuelBurnSeconds('wooden_pickaxe') / 10, 1)
assert.strictEqual(fuelBurnSeconds('stick') / 10, 0.5)
assert.strictEqual(fuelBurnSeconds('bamboo') / 10, 0.25)
assert.strictEqual(fuelBurnSeconds('crimson_planks'), 0, 'nether wood does not burn')
assert.strictEqual(fuelBurnSeconds('iron_ingot'), 0)
// smelting recipes / XP / categories
assert.deepStrictEqual(smeltInfoFor('raw_iron'), { input: 'raw_iron', output: 'iron_ingot', xp: 0.7, category: 'ore' })
assert.strictEqual(smeltInfoFor('ancient_debris').xp, 2)
assert.strictEqual(smeltInfoFor('beef').category, 'food')
assert.strictEqual(smeltInfoFor('oak_log').output, 'charcoal')
assert.strictEqual(smeltInfoFor('crimson_stem'), null)
assert.strictEqual(smeltInfoFor('iron_chestplate').output, 'iron_nugget')
// live-like decision: backlog vs fuel capacity, pending furnace
const d = furnaceInfoDecision({ carried: { raw_iron: 6, beef: 4, coal: 1, oak_log: 2, furnace: 1 }, chest: { raw_gold: 2, charcoal: 2 },
  pending: { x: 1, y: 64, z: 2, raw: 'beef', cooked: 'cooked_beef', batch: 4, ageSec: 30, dist: 12 } })
assert.strictEqual(d.backlog, 14) // 6 iron + 4 beef + 2 gold + 2 logs(charcoal)
assert.strictEqual(d.byCat.ore, 8); assert.strictEqual(d.byCat.food, 4); assert.strictEqual(d.byCat.other, 2)
assert.strictEqual(d.fuelCapacity, 27) // coal 8 + 2 logs 3 + 2 charcoal 16
assert(d.xpPotential > 7 && d.summary.includes('pending furnace') && d.summary.includes('no fuel quota'))
assert(d.opportunity.includes('4 planks smelts 6'))
// marginal fuel value decays as capacity covers backlog, never a cliff/quota
const scarce = furnaceInfoDecision({ carried: { raw_iron: 32 } })
const plenty = furnaceInfoDecision({ carried: { raw_iron: 32, coal: 16 } })
assert(scarce.marginal > plenty.marginal && plenty.marginal > 0)
assert.strictEqual(scarce.fuelCapacity, 0)
// KB coverage: furnace detail + new game-rule categories
const kb = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data/knowledge.json'), 'utf8'))
const cats = kb.humanTechniques.categories
assert.ok(Object.keys(cats).length >= 28, 'KB categories ' + Object.keys(cats).length) // grows as categories are added
const smelt = cats.smeltingFuel.rules.join('\n')
for (const kw of ['lava bucket 100', 'coal block 80', 'dried kelp block 20', 'blaze rod 12', 'blast furnace', 'hopper', 'charcoal']) assert(smelt.includes(kw), kw)
for (const cat of ['brewingPotions', 'redstoneBasics', 'dimensionTravel', 'workstations']) assert(cats[cat] && cats[cat].rules.length >= 3, cat)
assert(cats.brewingPotions.rules.join(' ').includes('blaze powder'))
assert(cats.redstoneBasics.rules.join(' ').includes('15 blocks'))
assert(cats.dimensionTravel.rules.join(' ').includes('8x'))
assert.strictEqual(kb.humanTechniques.reflexIndex.furnace, 'smeltingFuel')
assert.strictEqual(kb.humanTechniques.reflexIndex.brewing, 'brewingPotions')
console.log('test-furnace-info PASS backlog=' + d.backlog + ' fuelCapacity=' + d.fuelCapacity + ' categories=28 rules=' + Object.values(cats).reduce((t, c) => t + c.rules.length, 0))
