// DEATH254_GAP_RAY_SEAL_VERIFY_V1 (death #254, 2026-12-25 15:05 Taipei):
// y46 cave, faces=3+roof sheltered=true cover=0.813, one side open,
// diorite x2 not recognised as sealing material (placing 0), low-hp dawn
// wait held in the gap, skeleton 1.5-2.2 shot hp5.5->0.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH254_GAP_RAY_SEAL_VERIFY_V1'), 'marker present')
assert.ok(src.includes("'andesite', 'diorite', 'granite', 'tuff'"), 'stone variants are sealing material')
assert.ok(src.includes('sheltered claim priced down'), 'sealShelter claim priced by gap ray')
assert.ok(src.includes('death254GapRayNow().commit'), 'nightShelter/nightWork verify gap before wait')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const death254GapRayDecision = extract('death254GapRayDecision')
const sealingMaterialOrder = extract('sealingMaterialOrder')
const SEALING_PLACEABLE_COST = { crafting_table: 1, furnace: 2 }

// Replay: faces3+roof open2, diorite x2 carried, hp5.5, skeleton 2.2 fresh.
const replay = death254GapRayDecision({ faces: 3, roof: true, openCells: 2, hp: 5.5, food: 1, sealBlocks: 2, placingFails: 1 }, { name: 'skeleton', d: 2.2, los: true, recentDamageMs: 500 })
assert.strictEqual(replay.action, 'reseal', 'carried diorite reseals gap ' + JSON.stringify(replay))
assert.ok(replay.commit && replay.resealValue > replay.waitValue, 'reseal beats dawn wait')
// Earlier, before fresh hits at hp15: ranged envelope + gap still commits.
const early = death254GapRayDecision({ faces: 3, roof: true, openCells: 2, hp: 15, food: 5, sealBlocks: 2 }, { name: 'skeleton', d: 6, los: true, recentDamageMs: null })
assert.ok(early.commit, 'gap ray priced before first hit ' + JSON.stringify(early))
// No blocks + fresh hits: dig down / relocate, not wait.
const noBlocks = death254GapRayDecision({ faces: 3, roof: true, openCells: 2, hp: 3, food: 1, sealBlocks: 0, placingFails: 2 }, { name: 'skeleton', d: 1.5, los: true, recentDamageMs: 300 })
assert.strictEqual(noBlocks.action, 'digDown', 'no material digs down ' + JSON.stringify(noBlocks))
// Calm enclosed: no gap, or gap with no hostile/no fresh evidence, waits.
assert.strictEqual(death254GapRayDecision({ faces: 4, roof: true, openCells: 0, hp: 5, sealBlocks: 0 }, { name: 'skeleton', d: 2, recentDamageMs: 300 }).action, 'wait', 'fully sealed waits')
assert.strictEqual(death254GapRayDecision({ faces: 3, roof: true, openCells: 2, hp: 20, sealBlocks: 2 }, {}).action, 'wait', 'no hostile gap does not churn')
assert.strictEqual(death254GapRayDecision({ faces: 3, roof: true, openCells: 2, hp: 20, sealBlocks: 2 }, { name: 'skeleton', d: 30, los: false, recentDamageMs: null }).action, 'wait', 'far no-LOS no-fire collapses')
// Material order recognises diorite/granite/andesite.
assert.ok(sealingMaterialOrder({ diorite: 2 }).includes('diorite'), 'diorite sealing material')
assert.ok(sealingMaterialOrder({ granite: 1, andesite: 1 }).length === 2, 'granite/andesite sealing material')
console.log('test-death254-gap-ray-seal-verify PASS', replay.reason, '|', early.reason)
