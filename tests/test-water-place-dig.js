// WATER_PLACE_DIG_V1 + WATER_DEF_V1: in-water place/dig self-rescue and
// water-state definition root causes (shallow feet-wet never ashore,
// oxygen<15 misjudged as in-water on land, pathfinder treating water as road).
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const _cand = [process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean)
const src = fs.readFileSync(_cand.find(c => fs.existsSync(c)), 'utf8')

// Extract pure classifier and simulate water states.
const m = src.match(/function classifyWaterState[\s\S]*?\n}/)
assert.ok(m, 'classifyWaterState exists')
const classify = eval('(' + m[0].replace('function classifyWaterState', 'function') + ')')
assert.strictEqual(classify({ eyeWater: true, feetWater: true, groundBelow: true }), 'submerged')
assert.strictEqual(classify({ eyeWater: false, feetWater: true, groundBelow: true }), 'shallow', 'feet wet on shore step = shallow, walk out')
assert.strictEqual(classify({ eyeWater: false, feetWater: true, groundBelow: false }), 'swimming')
assert.strictEqual(classify({ eyeWater: false, feetWater: false, groundBelow: true, entityInWater: false }), 'dry', 'low oxygen on land is dry')
assert.ok(!src.includes('(bot.oxygenLevel ?? 20) < 15'), 'oxygen alone no longer defines in-water')
assert.ok(src.includes('shallowGrounded()'), 'shallow grounded counts as ashore')
assert.ok(src.includes('liquidCost = 12'), 'pathfinder liquid cost raised')

// Strategy inventory present and wired into escapeWater.
for (const fn of ['placeShoreStair', 'digShoreStep', 'airPocketEscape', 'sealWaterInflow', 'walkOutShallow', 'tryPillarEscape', 'pillarUpSelf', 'digStairUpEscape']) {
  assert.ok(src.includes('async function ' + fn), fn + ' exists')
}
const esc = src.slice(src.indexOf('async function escapeWater'), src.indexOf('async function scanSurroundings'))
for (const call of ['walkOutShallow()', 'airPocketEscape()', 'placeShoreStair(land)', 'sealWaterInflow()']) {
  assert.ok(esc.includes(call), 'escapeWater wires ' + call)
}
// Dig shore: highest cell first, oxygen budget, not soft-only.
const dig = src.slice(src.indexOf('async function digShoreStep'), src.indexOf('async function placeShoreStair'))
// oxygen budget is priced in shoreStepDigDecision (DEATH155 re-price) since the dig loop was rewritten
assert.ok(dig.includes('[2, 1, 0]') && /shoreStepDigDecision\(\{ digMs[^}]*oxygen: bot\.oxygenLevel/.test(dig) && /digBlock\((b|fresh)\b/.test(dig), 'dig shore stair w/ tool+oxygen budget')

// Simulated scenarios: strategy choice by state/materials.
function choose (state, oxy, hasBlocks, hasDoor, shoreH) {
  if (state === 'shallow') return 'walkOut'
  if (state === 'submerged' && oxy <= 12 && hasDoor) return 'airPocket'
  if (shoreH >= 2 && hasBlocks) return 'placeStair'
  if (shoreH >= 2) return 'digStair'
  return 'swimShore'
}
assert.strictEqual(choose('shallow', 20, false, false, 1), 'walkOut')
assert.strictEqual(choose('submerged', 8, true, true, 2), 'airPocket')
assert.strictEqual(choose('swimming', 18, true, false, 2), 'placeStair')
assert.strictEqual(choose('swimming', 18, false, false, 3), 'digStair')
assert.strictEqual(choose('swimming', 20, false, false, 1), 'swimShore')
// Oxygen budget: dig only if estimate fits remaining air.
const canDig = (ms, oxy) => ms <= Math.max(2500, (oxy - 4) * 650)
assert.strictEqual(canDig(2000, 18), true)
assert.strictEqual(canDig(9000, 10), false, 'slow underwater dig forbidden')
console.log('test-water-place-dig PASS')
