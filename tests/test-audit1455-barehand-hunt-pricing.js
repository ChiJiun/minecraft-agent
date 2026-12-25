// AUDIT1455_BAREHAND_HUNT_PRICING_V1 replay: 2026-12-25 14:55 Taipei.
// No weapon meant never hunt: collectFood cancelled barehanded chicken
// all daylight 06:33-06:57Z (chop trees first) while gatherWood got
// zero cliff logs and farm 51-94 away was too far empty; hp15 food3->1.
// Barehand chase must be priced, not gated: near low-hp prey at low
// food with no craftable weapon hunts; far 7-hit pig still defers.
const fs = require('fs'); const assert = require('assert'); const _p = require('path')
const cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js'), _p.join(__dirname, '../../next/bot.js')].filter(Boolean)
const src = fs.readFileSync(cand.find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('AUDIT1455_BAREHAND_HUNT_PRICING_V1'), 'marker')
assert.ok(!src.includes('do not chase barehanded'), 'binary gate removed')
const a = src.indexOf('const ANIMAL_HP'); const b = src.indexOf('function respawnRetrieveDecision', a)
assert.ok(a > 0 && b > a); eval(src.slice(a, b))
// Audit scene: chicken near, food 2, no weapon materials -> hunt.
const chicken = barehandHuntDecision({ animal: 'chicken', dist: 12, dy: 0, food: 2, canCraftWeapon: false, hostileDist: 999 })
assert.strictEqual(chicken.hunt, true, 'near chicken low food: ' + JSON.stringify(chicken))
assert.strictEqual(chicken.hits, 3)
// 06:57Z pig at 31.6, 7 bare hits -> defer even at food 2.
const pig = barehandHuntDecision({ animal: 'pig', dist: 31.6, dy: 0, food: 2, canCraftWeapon: false, hostileDist: 999 })
assert.strictEqual(pig.hunt, false, 'far pig defers: ' + JSON.stringify(pig))
assert.strictEqual(pig.hits, 7)
// Weapon materials in hand + fed: make weapon first, even near chicken.
assert.strictEqual(barehandHuntDecision({ animal: 'chicken', dist: 12, dy: 0, food: 18, canCraftWeapon: true, hostileDist: 999 }).hunt, false)
// Far chicken defers; near rabbit (3hp) hunts; hostile shadow defers.
assert.strictEqual(barehandHuntDecision({ animal: 'chicken', dist: 30, dy: 0, food: 2, canCraftWeapon: false, hostileDist: 999 }).hunt, false)
assert.strictEqual(barehandHuntDecision({ animal: 'rabbit', dist: 10, dy: 0, food: 3, canCraftWeapon: false, hostileDist: 999 }).hunt, true)
assert.strictEqual(barehandHuntDecision({ animal: 'chicken', dist: 12, dy: 0, food: 2, canCraftWeapon: false, hostileDist: 5 }).hunt, false)
// Monotonic: closer / lower food never makes barehand less attractive.
const near = barehandHuntDecision({ animal: 'chicken', dist: 6, dy: 0, food: 2, canCraftWeapon: false, hostileDist: 999 })
assert.ok(near.huntValue > chicken.huntValue)
console.log('test-audit1455-barehand-hunt-pricing PASS', JSON.stringify({ chicken, pig }))
