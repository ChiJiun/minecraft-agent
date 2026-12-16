// DEATH118_SHORE_SHELTER_ARBITRATION_V1: death #118 (2026-12-16) night
// shore seal at (-75,62,982), hp20, no dirt/planks but birch_log x2.
// digInNow dug adjacent dirt for sealing material, every dig was
// hostile-aborted as a drowned closed 6.4 -> 0.5, retrying next cells
// until killed; escapeWater/nightShelter preempted each other at the
// shallow shore. Fix: craft planks from logs, shallow-grounded shelter
// ownership, abort-evidence pricing to relocate inland.
const fs = require('fs')
const assert = require('assert')
const bot = fs.readFileSync(require('path').join(__dirname, '../src/bot/bot.js'), 'utf8')
function extract (name) {
  const m = bot.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const decide = extract('shoreShelterDecision')
const arb = extract('shoreWaterArbitrationDecision')
// Death #118 replay: no blocks, 2 logs, drowned closing -> craft planks.
assert.strictEqual(decide({ blocks: 0, logs: 2, openCells: 9, hostileDist: 6.4, hp: 20, digAborts: 0 }).action, 'craftPlanks', 'logs in hand become sealing planks, no exposed digging')
// No convertible material, repeated hostile-aborted digs -> relocate.
assert.strictEqual(decide({ blocks: 0, logs: 0, hostileDist: 4.8, hp: 20, digAborts: 2 }).action, 'relocate', 'abort evidence prices relocation over next adjacent cell')
assert.strictEqual(decide({ blocks: 0, logs: 0, hostileDist: 2.4, hp: 6.8, digAborts: 3 }).action, 'relocate', 'low hp close hostile relocates')
// Blocks in hand -> seal.
assert.strictEqual(decide({ blocks: 8, logs: 0, openCells: 9, hostileDist: 5, hp: 20, digAborts: 0 }).action, 'seal', 'blocks seal in place')
// Distant hostile, no aborts, no material: adjacent digging still allowed.
assert.strictEqual(decide({ blocks: 0, logs: 0, hostileDist: 30, hp: 20, digAborts: 0 }).action, 'digMaterial', 'safe material digging not banned')
// Shallow grounded shore: shelter owns slot, no escapeWater ping-pong.
assert.strictEqual(arb({ waterState: 'shallow', shallowGrounded: true, oxygen: 20 }).owner, 'shelter', 'shallow grounded shelter owns')
assert.strictEqual(arb({ waterState: 'shallow', shallowGrounded: false, oxygen: 20 }).owner, 'shelter', 'shallow not emergency by itself')
// Real water danger still escapeWater immediately.
assert.strictEqual(arb({ waterState: 'submerged', shallowGrounded: false, oxygen: 20 }).owner, 'escapeWater', 'submerged escapes')
assert.strictEqual(arb({ waterState: 'swimming', shallowGrounded: false, oxygen: 18 }).owner, 'escapeWater', 'swimming escapes')
assert.strictEqual(arb({ waterState: 'shallow', shallowGrounded: true, oxygen: 12 }).owner, 'escapeWater', 'falling oxygen preempts shelter')
assert.ok(bot.includes('DEATH118_SHORE_SHELTER_ARBITRATION_V1'), 'marker present')
assert.ok(bot.includes('DEATH118 craft planks from logs'), 'craft wiring logged')
assert.ok(bot.includes('DEATH118 relocate inland'), 'relocate wiring logged')
assert.ok(bot.includes('physicallyInWater() && !shallowGrounded()'), 'fleeOrFight shallow wiring')
console.log('test-death118-shore-shelter PASS')
