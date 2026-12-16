// AUDIT1755_OFFHAND_FOOD_EAT_V1 (2026-12-16 audit 17:55 Taipei):
// hp10/food14, cooked_chicken only in offhand (slot 45), raw porkchop in
// hotbar: eat circuit opened after 13 failures, !consume said "do not
// have any cooked_chicken", hunger reflex circuit_open, offhand flipped
// torch/chicken without eating. item() = bot.inventory.items() excludes
// slot 45, so chooseFoodToEat never ranked the cooked food and the
// raw-reserve veto returned null. Food selection must include offhand.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1755_OFFHAND_FOOD_EAT_V1'), 'marker present')
assert.ok(src.includes('FOODS.filter(n => foodItem(n))'), 'chooseFoodToEat ranks offhand food')
assert.ok(src.includes('foodItem(best.name)'), 'chooseFoodToEat returns offhand item')
assert.ok(src.includes('!item(food.name) || bot.health <= 12'), 'offhand-only food eats from offhand')

const m = src.match(/function foodItem \(name\) \{[^\n]*\}/)
assert.ok(m, 'foodItem extract')
// Audit replay: inventory has raw porkchop only; cooked chicken in slot 45.
global.bot = { inventory: { slots: { 45: { name: 'cooked_chicken', count: 1 } } } }
global.item = name => (name === 'porkchop' ? { name, count: 1 } : undefined)
const foodItem = eval('(' + m[0].replace('function foodItem', 'function') + ')')
assert.strictEqual(foodItem('cooked_chicken').name, 'cooked_chicken', 'offhand cooked chicken found')
assert.strictEqual(foodItem('porkchop').name, 'porkchop', 'inventory food still found')
assert.strictEqual(foodItem('bread'), null, 'absent food stays absent')
// Inventory copy wins over offhand copy (main-hand path unchanged).
global.item = name => ({ name, count: 2 })
assert.strictEqual(foodItem('cooked_chicken').count, 2, 'inventory copy preferred')
// Empty offhand does not throw.
global.bot = { inventory: { slots: {} } }
global.item = () => undefined
assert.strictEqual(foodItem('cooked_chicken'), null, 'empty offhand safe')
console.log('test-audit1755-offhand-food-eat PASS')
