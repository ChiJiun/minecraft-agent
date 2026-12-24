// DEATH241_SHORE_YIELD_V1 (death #241, 2026-12-24 18:01 Taipei):
// escapeWater oscillated at the shore lip (-9,62,799), inWater=false
// and oxygen=20 for most of 90s, while a pillager at 6.2 blocks shot
// hp20->0. DEATH152 priced shallow-grounded shore as land but excluded
// escapeWater owning the body, so damage reflexes stayed water-
// suppressed and fleeOrFight could not interrupt escapeWater.
const fs = require('fs')
const assert = require('assert')
const _p = require('path')
const src = fs.readFileSync([process.env.BOT_JS, _p.join(__dirname, '../src/bot/bot.js')].filter(Boolean).find(c => fs.existsSync(c)), 'utf8')
assert.ok(src.includes('DEATH241_SHORE_YIELD_V1'), 'marker present')
assert.ok(src.includes('escapeWater yields body to combat reflex'), 'requestReflex wiring')
assert.ok(src.includes('__shoreYield241At'), 'yield timestamp wiring')
function extract (name) {
  const m = src.match(new RegExp('function ' + name + ' \\([\\s\\S]*?\\n\\}'))
  assert.ok(m, name + ' extract')
  return eval('(' + m[0].replace('function ' + name, 'function') + ')')
}
const decide = extract('death241ShoreYieldDecision')

// Replay: shallow shore, pillager 6.2, fresh hit, hp9, oxygen 20.
const replay = decide({ hostileName: 'pillager', hostileDist: 6.2, recentDamageMs: 500, hp: 9, oxygen: 20, shallowGrounded: true })
assert.strictEqual(replay.yield, true, 'death241 replay yields ' + JSON.stringify(replay))
// First hit ashore at full hp also yields (hp17, pillager 5.6).
assert.strictEqual(decide({ hostileName: 'pillager', hostileDist: 5.6, recentDamageMs: 300, hp: 17, oxygen: 20, shallowGrounded: true }).yield, true, 'first shore hit yields')
// Verified ashore under ranged fire yields.
assert.strictEqual(decide({ hostileName: 'skeleton', hostileDist: 9, recentDamageMs: 1000, hp: 15, oxygen: 20, ashoreVerified: true }).yield, true, 'ashore ranged yields')
// Melee contact on shore yields.
assert.strictEqual(decide({ hostileName: 'zombie', hostileDist: 2, recentDamageMs: 500, hp: 18, oxygen: 20, shallowGrounded: true }).yield, true, 'shore melee contact yields')

// Preserved: deep water / not grounded never yields (audit0355).
assert.strictEqual(decide({ hostileName: 'pillager', hostileDist: 6.2, recentDamageMs: 500, hp: 9, oxygen: 20 }).yield, false, 'deep water keeps escapeWater')
// Submerged eye on low oxygen keeps escapeWater even if shallow flag set.
assert.strictEqual(decide({ hostileName: 'pillager', hostileDist: 6.2, recentDamageMs: 500, hp: 9, oxygen: 4, shallowGrounded: true, eyeWater: true }).yield, false, 'low oxygen submerged keeps escape')
// Calm distant ranged hostile, no damage: escape continues to finish.
assert.strictEqual(decide({ hostileName: 'pillager', hostileDist: 15, recentDamageMs: null, hp: 20, oxygen: 20, shallowGrounded: true }).yield, false, 'calm distant pillager no yield')
// Neutral enderman at 7.6, no damage (earlier death241 phase): no yield.
assert.strictEqual(decide({ hostileName: 'enderman', hostileDist: 7.6, recentDamageMs: null, hp: 20, oxygen: 20, shallowGrounded: true }).yield, false, 'neutral enderman no yield')
// Stale damage decays: pillager 12, hit 30s ago, full hp -> escape.
assert.strictEqual(decide({ hostileName: 'pillager', hostileDist: 12, recentDamageMs: 30000, hp: 20, oxygen: 20, shallowGrounded: true }).yield, false, 'stale damage decays')

console.log('test-death241-shore-yield PASS')
