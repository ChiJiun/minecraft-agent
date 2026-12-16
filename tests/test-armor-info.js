// ARMOR_INFO_V1: armor effects as facts (points/toughness/durability/cost,
// Java damage formula, missing/craftable/marginal), no armor quota.
const fs = require('fs'); const path = require('path'); const assert = require('assert')
const src = fs.readFileSync(path.join(__dirname, '..', 'src/bot/bot.js'), 'utf8')
assert(src.includes('ARMOR_INFO_V1'))
assert(src.includes('Armor knowledge (ARMOR_INFO_V1, live facts not a quota)'), 'brief presents armor facts')
assert(src.includes('armor-info'), 'KB executable check wired')
const a = src.indexOf('const ARMOR_INFO'); const b = src.indexOf('function liveArmorInfo', a)
assert(a > 0 && b > a); eval(src.slice(a, b))
// set totals from game mechanics
const setPts = kind => ['helmet','chestplate','leggings','boots'].reduce((t, s) => t + armorPieceInfo(kind + '_' + s).points, 0)
assert.strictEqual(setPts('leather'), 7); assert.strictEqual(setPts('golden'), 11)
assert.strictEqual(setPts('chainmail'), 12); assert.strictEqual(setPts('iron'), 15)
assert.strictEqual(setPts('diamond'), 20); assert.strictEqual(setPts('netherite'), 20)
assert.strictEqual(armorPieceInfo('turtle_helmet').points, 2)
assert.strictEqual(armorPieceInfo('iron_chestplate').cost, 8)
// Java formula: small hit ~4%/point, big hit pierces iron, toughness resists
assert.strictEqual(armorDamageAfter(3, 0, 0), 3)
assert(armorDamageAfter(3, 15, 0) < 1.5 && armorDamageAfter(3, 15, 0) > 1.3)
assert(armorDamageAfter(20, 15, 0) > 11, 'big hit pierces iron (no toughness)')
assert(armorDamageAfter(20, 20, 8) < armorDamageAfter(20, 20, 0), 'toughness resists piercing')
// live-like state: naked, 7 iron ingots, shield carried
const naked = armorInfoDecision({ worn: {}, carried: { shield: 1 }, materials: { iron_ingot: 7, leather: 0 }, shieldCarried: true })
assert.strictEqual(naked.points, 0); assert.strictEqual(naked.missing.length, 4)
assert(naked.feasible.some(c => c.name === 'iron_leggings' && c.gain === 5), '7 iron can craft leggings now')
assert(naked.feasible.some(c => c.name === 'iron_boots'))
assert(!naked.feasible.some(c => c.name === 'iron_chestplate'), 'chestplate needs 8, shortBy shown')
assert.strictEqual(naked.craftable.find(c => c.name === 'iron_chestplate').shortBy, 1)
assert(naked.summary.includes('armor 0/20') && naked.summary.includes('no armor quota'))
// marginal decays continuously with points, never a cliff
const partial = armorInfoDecision({ worn: { chestplate: 'iron_chestplate', leggings: 'iron_leggings' }, materials: { iron_ingot: 9 } })
const full = armorInfoDecision({ worn: { helmet: 'diamond_helmet', chestplate: 'diamond_chestplate', leggings: 'diamond_leggings', boots: 'diamond_boots' }, materials: {} })
assert(naked.marginal > partial.marginal && partial.marginal > full.marginal && full.marginal > 0)
assert.strictEqual(partial.points, 11); assert.deepStrictEqual(partial.missing, ['helmet', 'boots'])
// carried upgrade gain + leather craftable
const carried = armorInfoDecision({ worn: { helmet: 'leather_helmet' }, carried: { turtle_helmet: 1 }, materials: { leather: 8 } })
assert.strictEqual(carried.equipGain[0].name, 'turtle_helmet'); assert.strictEqual(carried.equipGain[0].gain, 1)
assert(carried.feasible.some(c => c.name === 'leather_chestplate'))
// KB rules present
const kb = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data/knowledge.json'), 'utf8'))
const rules = kb.humanTechniques.categories.basicGameRules.rules.join('\n')
assert(rules.includes('ARMOR_INFO_V1') && rules.includes('leather 7') && rules.includes('Protection'))
console.log('test-armor-info PASS nakedMarginal=' + naked.marginal + ' partial=' + partial.marginal + ' full=' + full.marginal)
